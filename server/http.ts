// Web addresses (DESIGN.md 12.7): pages, static files and the health check.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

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
};

export interface StaticRoots {
  /** dist/: compiled client/ and shared/ code, pages. */
  dist: string;
  /** assets/: sprites, sounds, levels. */
  assets: string;
}

const PHONE_PAGE = /^\/c\/[A-Za-z]{4}\/?$/;

export async function handleHttp(req: IncomingMessage, res: ServerResponse, roots: StaticRoots): Promise<void> {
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

  let file: string | null = null;
  if (path === '/') file = join(roots.dist, 'client/tv/index.html');
  else if (PHONE_PAGE.test(path)) file = join(roots.dist, 'client/phone/index.html');
  else if (path.startsWith('/client/')) file = inside(join(roots.dist, 'client'), path.slice('/client/'.length));
  else if (path.startsWith('/shared/')) file = inside(join(roots.dist, 'shared'), path.slice('/shared/'.length));
  else if (path.startsWith('/assets/')) file = inside(roots.assets, path.slice('/assets/'.length));

  const type = file ? TYPES[extname(file).toLowerCase()] : undefined;
  if (!file || !type) return notFound(res);

  let size: number;
  try {
    const info = await stat(file);
    if (!info.isFile()) return notFound(res);
    size = info.size;
  } catch {
    return notFound(res);
  }

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': size,
    // Proper caching with versioned addresses comes with the bandwidth rules (12.6).
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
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
