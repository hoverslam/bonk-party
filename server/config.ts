// Settings from environment variables (DESIGN.md 13.2).

import { log, setLogLevel, type LogLevel } from './log.js';

/** Server safety limits (12.5). */
export interface Limits {
  maxRooms: number;
  maxConnections: number;
  maxConnectionsPerIp: number;
  maxRoomsPerIp: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxRooms: 20,
  maxConnections: 200,
  maxConnectionsPerIp: 12,
  maxRoomsPerIp: 2,
};

export interface Config {
  port: number;
  /** Base URL for the QR code, without trailing slash. '' = use the TV page's address. */
  publicUrl: string;
  limits: Limits;
  /** Take visitors' addresses from X-Forwarded-For (a proxy in front of the container). */
  trustProxy: boolean;
  logLevel: LogLevel;
}

const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const logLevel = (LEVELS as readonly string[]).includes(env.LOG_LEVEL ?? '') ? (env.LOG_LEVEL as LogLevel) : 'info';
  setLogLevel(logLevel);

  let port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    log.warn(`Invalid PORT "${env.PORT}", using 8080`);
    port = 8080;
  }

  let publicUrl = (env.PUBLIC_URL ?? '').trim();
  if (publicUrl) {
    try {
      const url = new URL(publicUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('not http(s)');
      publicUrl = url.href.replace(/\/+$/, '');
    } catch {
      log.warn(`Ignoring PUBLIC_URL "${publicUrl}": not an http:// or https:// URL`);
      publicUrl = '';
    }
  }

  const limits: Limits = {
    maxRooms: count(env, 'MAX_ROOMS', DEFAULT_LIMITS.maxRooms),
    maxConnections: count(env, 'MAX_CONNECTIONS', DEFAULT_LIMITS.maxConnections),
    maxConnectionsPerIp: count(env, 'MAX_CONNECTIONS_PER_IP', DEFAULT_LIMITS.maxConnectionsPerIp),
    maxRoomsPerIp: count(env, 'MAX_ROOMS_PER_IP', DEFAULT_LIMITS.maxRoomsPerIp),
  };

  let trustProxy = true;
  const proxy = (env.TRUST_PROXY ?? '').trim().toLowerCase();
  if (proxy === 'false' || proxy === '0' || proxy === 'no') trustProxy = false;
  else if (proxy && proxy !== 'true' && proxy !== '1' && proxy !== 'yes') log.warn(`Invalid TRUST_PROXY "${env.TRUST_PROXY}", using true`);

  return { port, publicUrl, limits, trustProxy, logLevel };
}

/** A whole number of at least 1 from the environment, or the default. */
function count(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1) return n;
  log.warn(`Invalid ${name} "${raw}", using ${fallback}`);
  return fallback;
}
