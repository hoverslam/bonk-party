// Wires HTTP, WebSocket and rooms together into one server.

import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { handleHttp, type StaticRoots } from './http.js';
import { log } from './log.js';
import { Rooms, type Peer } from './rooms.js';
import { acceptUpgrade, type WsOptions } from './ws.js';

export interface AppOptions {
  publicUrl: string;
  phoneGraceMs?: number;
  tvGraceMs?: number;
  ws?: Partial<WsOptions>;
  roots?: StaticRoots;
}

export interface App {
  server: Server;
  rooms: Rooms;
}

/** The app's root folder: dist/server/app.js -> ../.. */
const APP_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export function createApp(opts: AppOptions): App {
  const roots: StaticRoots = opts.roots ?? { dist: `${APP_ROOT}dist`, assets: `${APP_ROOT}assets` };
  const wsOptions: WsOptions = {
    maxPayload: 1024, // 12.5
    heartbeatMs: 20_000,
    idleTimeoutMs: 60_000,
    ...opts.ws,
  };
  const rooms = new Rooms({
    publicUrl: opts.publicUrl,
    phoneGraceMs: opts.phoneGraceMs ?? 30_000, // 12.3
    tvGraceMs: opts.tvGraceMs ?? 60_000, // 12.3
  });

  const server = createServer((req, res) => {
    res.on('finish', () => log.debug(`HTTP ${req.socket.remoteAddress} ${req.method} ${req.url} ${res.statusCode}`));
    handleHttp(req, res, roots).catch((err: unknown) => {
      log.error(`HTTP ${req.url}: ${String(err)}`);
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy();
    });
  });

  server.on('upgrade', (req, socket, head) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== '/ws') {
      socket.destroy();
      return;
    }
    const ws = acceptUpgrade(req, socket, head, wsOptions);
    log.debug(`WebSocket ${req.socket.remoteAddress} ${ws ? 'open' : 'refused'}`);
    if (!ws) return;
    const peer: Peer = {
      send: (msg) => ws.send(JSON.stringify(msg)),
      close: () => ws.close(),
    };
    ws.onMessage = (text) => rooms.handle(peer, text);
    ws.onClose = () => rooms.disconnect(peer);
  });

  server.on('close', () => rooms.shutdown());
  return { server, rooms };
}
