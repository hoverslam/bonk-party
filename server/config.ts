// Settings from environment variables (DESIGN.md 13.2).

import { log, setLogLevel, type LogLevel } from './log.js';

export interface Config {
  port: number;
  /** Base URL for the QR code, without trailing slash. '' = use the TV page's address. */
  publicUrl: string;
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

  return { port, publicUrl, logLevel };
}
