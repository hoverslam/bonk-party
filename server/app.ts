// Wires HTTP, WebSocket and rooms together into one server, with the connection limits (12.5).

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { ErrorMsg } from '../shared/protocol.js';
import { DEFAULT_LIMITS, type Limits } from './config.js';
import { createStaticSite, type StaticRoots } from './http.js';
import { log } from './log.js';
import { Rooms, type Peer } from './rooms.js';
import { acceptUpgrade, type WsOptions } from './ws.js';

export interface AppOptions {
  publicUrl: string;
  limits?: Partial<Limits>;
  /** Take visitors' addresses from X-Forwarded-For (default true). */
  trustProxy?: boolean;
  phoneGraceMs?: number;
  tvGraceMs?: number;
  ws?: Partial<WsOptions>;
  roots?: StaticRoots;
}

export interface App {
  server: Server;
  rooms: Rooms;
  /** Hash of the assets, part of their addresses (12.6). */
  version: string;
}

/** The app's root folder: dist/server/app.js -> ../.. */
const APP_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export function createApp(opts: AppOptions): App {
  const roots: StaticRoots = opts.roots ?? { dist: `${APP_ROOT}dist`, assets: `${APP_ROOT}assets` };
  const limits: Limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const trustProxy = opts.trustProxy ?? true;
  const wsOptions: WsOptions = {
    maxPayload: 1024, // 12.5
    heartbeatMs: 20_000,
    idleTimeoutMs: 60_000,
    maxMessagesPerSecond: 120,
    ...opts.ws,
  };
  const rooms = new Rooms({
    publicUrl: opts.publicUrl,
    phoneGraceMs: opts.phoneGraceMs ?? 30_000, // 12.3
    tvGraceMs: opts.tvGraceMs ?? 60_000, // 12.3
    maxRooms: limits.maxRooms,
    maxRoomsPerIp: limits.maxRoomsPerIp,
  });
  const site = createStaticSite(roots);

  const server = createServer((req, res) => {
    res.on('finish', () => log.debug(`HTTP ${clientIp(req, trustProxy)} ${req.method} ${req.url} ${res.statusCode}`));
    site.handle(req, res).catch((err: unknown) => {
      log.error(`HTTP ${req.url}: ${String(err)}`);
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy();
    });
  });

  let connections = 0;
  const perIp = new Map<string, number>();

  server.on('upgrade', (req, socket, head) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== '/ws') {
      socket.destroy();
      return;
    }
    const ip = clientIp(req, trustProxy);
    const ws = acceptUpgrade(req, socket, head, wsOptions);
    log.debug(`WebSocket ${ip} ${ws ? 'open' : 'refused'}`);
    if (!ws) return;

    // Over a limit: the handshake is done so the page can show why, then the connection closes.
    const fromIp = perIp.get(ip) ?? 0;
    const refused: ErrorMsg['code'] | null =
      connections >= limits.maxConnections ? 'busy' : fromIp >= limits.maxConnectionsPerIp ? 'too_many' : null;
    if (refused) {
      log.warn(`Refused a connection from ${ip}: ${refused === 'busy' ? `${connections} connections (MAX_CONNECTIONS)` : `it has ${fromIp} (MAX_CONNECTIONS_PER_IP)`}`);
      const msg: ErrorMsg = { t: 'error', code: refused };
      ws.send(JSON.stringify(msg));
      ws.close();
      return;
    }

    connections++;
    perIp.set(ip, fromIp + 1);
    const peer: Peer = {
      ip,
      send: (msg) => ws.send(JSON.stringify(msg)),
      close: () => ws.close(),
    };
    ws.onMessage = (text) => rooms.handle(peer, text);
    ws.onClose = () => {
      connections--;
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left > 0) perIp.set(ip, left);
      else perIp.delete(ip);
      if (ws.dropped > 0) log.warn(`${ip}: dropped ${ws.dropped} messages over the rate limit`);
      rooms.disconnect(peer);
    };
  });

  server.on('close', () => rooms.shutdown());
  return { server, rooms, version: site.version };
}

/**
 * The visitor's address. Behind a proxy every connection comes from the proxy, which adds the real
 * address as the last entry of X-Forwarded-For (12.5). Without a proxy that header could be faked,
 * so it is only used when trustProxy is on.
 */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const header = req.headers['x-forwarded-for'];
    const list = (Array.isArray(header) ? header.join(',') : (header ?? '')).split(',');
    const last = list[list.length - 1]!.trim();
    if (last) return normalizeIp(last);
  }
  return normalizeIp(req.socket.remoteAddress ?? '');
}

/** IPv4 addresses can arrive as IPv6 (::ffff:1.2.3.4); count both forms as one. */
function normalizeIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}
