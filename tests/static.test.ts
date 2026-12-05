// Bandwidth rules (DESIGN.md 12.6): versioned asset addresses cached for 7 days, pages and code checked
// each time with ETags, and pre-compressed .gz copies sent to browsers that accept gzip.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { get, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createApp, type App } from '../server/app.js';
import { createStaticSite } from '../server/http.js';
import { setLogLevel } from '../server/log.js';

setLogLevel('error');

interface Res {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** A plain GET, without the automatic decompression of fetch(). */
function request(base: string, path: string, headers: Record<string, string> = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    get(`http://${base}${path}`, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

async function listen(app: App): Promise<string> {
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

function close(app: App): void {
  app.server.close();
  app.server.closeAllConnections();
}

describe('the real pages and assets', () => {
  let app: App;
  let base: string;
  before(async () => {
    app = createApp({ publicUrl: '' });
    base = await listen(app);
  });
  after(() => close(app));

  test('pages carry the assets address with the version, and are checked each time', async () => {
    for (const path of ['/', '/c/ABCD']) {
      const res = await request(base, path);
      assert.equal(res.status, 200);
      assert.equal(res.headers['cache-control'], 'no-cache');
      assert.match(res.body.toString(), new RegExp(`<meta name="assets" content="/assets/v-${app.version}/"`));
      assert.equal((await request(base, path, { 'If-None-Match': res.headers.etag! })).status, 304);
    }
  });

  test('pages are sent compressed to browsers that accept gzip', async () => {
    const res = await request(base, '/', { 'Accept-Encoding': 'gzip, deflate' });
    assert.equal(res.headers['content-encoding'], 'gzip');
    assert.match(gunzipSync(res.body).toString(), /<title>Bonk Party<\/title>/);
  });

  test('assets: the current version is cached for 7 days, other addresses are checked each time', async () => {
    const current = await request(base, `/assets/v-${app.version}/levels/level1.json`);
    assert.equal(current.status, 200);
    assert.equal(current.headers['cache-control'], 'public, max-age=604800, immutable');
    for (const path of ['/assets/levels/level1.json', '/assets/v-00000000/levels/level1.json']) {
      const res = await request(base, path);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers['cache-control'], 'no-cache', path);
      assert.deepEqual(res.body, current.body);
    }
  });

  test('code is checked with an ETag; an unchanged file answers 304 with no body', async () => {
    const res = await request(base, '/client/tv/main.js');
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-cache');
    const again = await request(base, '/client/tv/main.js', { 'If-None-Match': res.headers.etag! });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0);
  });

  test('the phone controller page and its code stay under 100 KB', async () => {
    const files = ['/c/ABCD', '/client/phone/main.js', '/client/phone/awake.js', '/client/phone/style.css', '/client/common/socket.js', '/client/common/slots.js', '/client/common/assets.js', '/shared/protocol.js'];
    let total = 0;
    for (const f of files) total += (await request(base, f)).body.length;
    assert.ok(total < 100 * 1024, `${(total / 1024).toFixed(0)} KB`);
  });
});

describe('gzip copies and the assets version', () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'bonk-party-static-'));
    mkdirSync(join(dir, 'dist/client/tv'), { recursive: true });
    mkdirSync(join(dir, 'assets/levels'), { recursive: true });
    writeFileSync(join(dir, 'dist/client/tv/index.html'), '<meta name="assets" content="%ASSETS%">');
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('a .gz copy is sent when the browser accepts gzip, the file itself otherwise', async () => {
    const json = JSON.stringify({ name: 'x'.repeat(500) });
    writeFileSync(join(dir, 'assets/levels/a.json'), json);
    writeFileSync(join(dir, 'assets/levels/a.json.gz'), gzipSync(json));
    const app = createApp({ publicUrl: '', roots: { dist: join(dir, 'dist'), assets: join(dir, 'assets') } });
    const base = await listen(app);
    try {
      const gz = await request(base, '/assets/levels/a.json', { 'Accept-Encoding': 'gzip' });
      assert.equal(gz.headers['content-encoding'], 'gzip');
      assert.equal(gz.headers.vary, 'Accept-Encoding');
      assert.equal(gunzipSync(gz.body).toString(), json);
      const plain = await request(base, '/assets/levels/a.json');
      assert.equal(plain.headers['content-encoding'], undefined);
      assert.equal(plain.body.toString(), json);
      assert.notEqual(gz.headers.etag, plain.headers.etag);
      assert.equal((await request(base, '/assets/levels/a.json.gz')).status, 404, '.gz files are not served by name');

      // A file changed after its .gz was made (an edited level in a mounted folder): the .gz is skipped.
      const later = new Date(Date.now() + 60_000);
      utimesSync(join(dir, 'assets/levels/a.json'), later, later);
      const stale = await request(base, '/assets/levels/a.json', { 'Accept-Encoding': 'gzip' });
      assert.equal(stale.headers['content-encoding'], undefined);
      assert.equal(stale.body.toString(), json);
    } finally {
      close(app);
    }
  });

  test('the version changes when an asset changes', () => {
    const roots = { dist: join(dir, 'dist'), assets: join(dir, 'assets') };
    writeFileSync(join(dir, 'assets/levels/b.json'), '{}');
    const first = createStaticSite(roots).version;
    assert.match(first, /^[0-9a-f]{8}$/);
    assert.equal(createStaticSite(roots).version, first, 'same files, same version');
    writeFileSync(join(dir, 'assets/levels/b.json'), '{"changed":true}');
    assert.notEqual(createStaticSite(roots).version, first);
  });
});
