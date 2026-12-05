// Web addresses (DESIGN.md 12.7) and the bandwidth rules (12.6): pages, static files and the health check.
//
// Caching:
// - Pages (HTML) are never cached without asking: a new version always shows up. They are kept in memory,
//   with the address of the current assets filled in.
// - Assets are requested as /assets/v-<version>/..., where the version is a hash of every asset's name,
//   size and date. Those addresses are cached by the browser for 7 days. A new image (or a changed
//   mounted folder, after a restart) gets a new version, so browsers fetch the new files.
// - Everything else (code, assets without a version) is checked with the server each time (ETag),
//   and a file that didn't change answers 304 with no body.
// Compression: JS and JSON files have a .gz copy made while the image is built (scripts/compress.mjs);
// the server sends it to browsers that accept gzip, so it never compresses while running.

import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** File types that have a .gz copy; the others (images, sounds) are compressed already. */
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.txt']);

/** How long the browser keeps a versioned asset. */
const ASSET_MAX_AGE_S = 7 * 24 * 3600;

/** Where the pages ask for the assets' address. */
const ASSETS_PLACEHOLDER = '%ASSETS%';

export interface StaticRoots {
  /** dist/: compiled client/ and shared/ code, pages. */
  dist: string;
  /** assets/: sprites, sounds, levels. */
  assets: string;
}

export interface StaticSite {
  /** Hash of the assets, part of their addresses. */
  readonly version: string;
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
}

interface Page {
  body: Buffer;
  gzip: Buffer;
  etag: string;
}

const PHONE_PAGE = /^\/c\/[A-Za-z]{4}\/?$/;
const VERSION_SEGMENT = /^v-[0-9a-f]{8}$/;

export function createStaticSite(roots: StaticRoots): StaticSite {
  const version = assetsVersion(roots.assets);
  const assetsUrl = `/assets/v-${version}/`;
  const pages = {
    tv: loadPage(join(roots.dist, 'client/tv/index.html'), assetsUrl),
    phone: loadPage(join(roots.dist, 'client/phone/index.html'), assetsUrl),
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }

    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }

    if (path === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : 'ok');
      return;
    }

    if (path === '/') return sendPage(req, res, pages.tv);
    if (PHONE_PAGE.test(path)) return sendPage(req, res, pages.phone);

    let file: string | null = null;
    let cache = 'no-cache';
    if (path.startsWith('/client/')) file = inside(join(roots.dist, 'client'), path.slice('/client/'.length));
    else if (path.startsWith('/shared/')) file = inside(join(roots.dist, 'shared'), path.slice('/shared/'.length));
    else if (path.startsWith('/assets/')) {
      let rest = path.slice('/assets/'.length);
      const first = rest.slice(0, rest.indexOf('/'));
      if (VERSION_SEGMENT.test(first)) {
        rest = rest.slice(first.length + 1);
        // An older version's address (a page loaded before an update) gets today's file, uncached.
        if (first === `v-${version}`) cache = `public, max-age=${ASSET_MAX_AGE_S}, immutable`;
      }
      file = inside(roots.assets, rest);
    }

    const ext = file ? extname(file).toLowerCase() : '';
    const type = TYPES[ext];
    if (!file || !type) return notFound(res);

    const info = await fileInfo(file);
    if (!info) return notFound(res);

    const headers: Record<string, string | number> = {
      'Content-Type': type,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    };
    let send = file;
    let size = info.size;
    let etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
    if (COMPRESSIBLE.has(ext)) {
      headers.Vary = 'Accept-Encoding';
      const gz = acceptsGzip(req) ? await fileInfo(`${file}.gz`) : null;
      // A .gz older than its file is left over from before the file changed (a mounted folder): skip it.
      if (gz && gz.mtimeMs >= info.mtimeMs) {
        send = `${file}.gz`;
        size = gz.size;
        etag = `${etag.slice(0, -1)}-gz"`;
        headers['Content-Encoding'] = 'gzip';
      }
    }
    headers.ETag = etag;

    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers).end();
      return;
    }
    headers['Content-Length'] = size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(send)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  return { version, handle };
}

function sendPage(req: IncomingMessage, res: ServerResponse, page: Page | null): void {
  if (!page) return notFound(res);
  const gzip = acceptsGzip(req);
  const etag = `"${page.etag}${gzip ? '-gz' : ''}"`;
  const headers: Record<string, string | number> = {
    'Content-Type': TYPES['.html']!,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept-Encoding',
    ETag: etag,
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers).end();
    return;
  }
  const body = gzip ? page.gzip : page.body;
  if (gzip) headers['Content-Encoding'] = 'gzip';
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

/** A page with the assets' address filled in, kept in memory with its gzip copy. Null if it is missing. */
function loadPage(file: string, assetsUrl: string): Page | null {
  let html: string;
  try {
    html = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const body = Buffer.from(html.replaceAll(ASSETS_PLACEHOLDER, assetsUrl));
  return { body, gzip: gzipSync(body, { level: 9 }), etag: createHash('sha1').update(body).digest('hex').slice(0, 16) };
}

/** A hash of every file in the assets folder: its path, size and date. */
function assetsVersion(root: string): string {
  const hash = createHash('sha1');
  let entries: string[] = [];
  try {
    entries = readdirSync(root, { recursive: true, encoding: 'utf8' }).sort();
  } catch {
    // No assets folder: a fixed version.
  }
  for (const rel of entries) {
    try {
      const info = statSync(join(root, rel));
      if (info.isFile()) hash.update(`${rel}\0${info.size}\0${Math.floor(info.mtimeMs)}\n`);
    } catch {
      // vanished while reading
    }
  }
  return hash.digest('hex').slice(0, 8);
}

async function fileInfo(file: string): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const info = await stat(file);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

function acceptsGzip(req: IncomingMessage): boolean {
  return /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
}

/** Resolves a relative path inside root, or null if it would leave root. */
function inside(root: string, relative: string): string | null {
  if (relative.includes('\0')) return null;
  const base = resolve(root);
  const full = resolve(base, relative);
  return full.startsWith(base + sep) ? full : null;
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
}
