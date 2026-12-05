// A small WebSocket server implementation (RFC 6455) covering what the game
// needs: text messages, ping/pong and close. No extensions, no binary messages.

import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const OP_CONTINUATION = 0x0;
const OP_TEXT = 0x1;
const OP_BINARY = 0x2;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

export const CLOSE_NORMAL = 1000;
export const CLOSE_PROTOCOL_ERROR = 1002;
export const CLOSE_UNSUPPORTED = 1003;
export const CLOSE_INVALID_DATA = 1007;
export const CLOSE_TOO_BIG = 1009;

export interface WsOptions {
  /** Largest accepted message in bytes. */
  maxPayload: number;
  /** How often the server pings. */
  heartbeatMs: number;
  /** A connection that sends nothing (not even a pong) for this long is dropped. */
  idleTimeoutMs: number;
  /** Messages beyond this many in one second are dropped (12.5). */
  maxMessagesPerSecond: number;
}

/**
 * Completes the WebSocket handshake for an HTTP upgrade request.
 * Returns null (and answers 400) if the request isn't a valid WebSocket upgrade.
 */
export function acceptUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, opts: WsOptions): WsConnection | null {
  const key = req.headers['sec-websocket-key'];
  const valid =
    req.method === 'GET' &&
    (req.headers.upgrade ?? '').toLowerCase() === 'websocket' &&
    req.headers['sec-websocket-version'] === '13' &&
    typeof key === 'string' &&
    Buffer.from(key, 'base64').length === 16;
  if (!valid) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return null;
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  const conn = new WsConnection(socket as Socket, opts);
  // Bytes that arrived with the handshake: handle them once the caller has set
  // onMessage, but before any later 'data' event.
  if (head.length > 0) queueMicrotask(() => conn.feed(head));
  return conn;
}

export class WsConnection {
  onMessage: (text: string) => void = () => {};
  onClose: () => void = () => {};

  readonly remoteAddress: string;

  private buf: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private fragmentBytes = 0;
  private inFragmentedMessage = false;
  private closing = false;
  private closed = false;
  private lastSeen = Date.now();
  private windowStart = 0;
  private windowMessages = 0;
  /** Messages dropped by the rate limit since the connection opened. */
  dropped = 0;
  private readonly heartbeat: NodeJS.Timeout;
  private static readonly utf8 = new TextDecoder('utf-8', { fatal: true });

  constructor(
    private readonly socket: Socket,
    private readonly opts: WsOptions,
  ) {
    this.remoteAddress = socket.remoteAddress ?? '';
    socket.setNoDelay?.(true); // button presses must not wait for Nagle's algorithm
    socket.on('data', (chunk: Buffer) => this.feed(chunk));
    socket.on('end', () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('close', () => this.finish());
    this.heartbeat = setInterval(() => this.tick(), opts.heartbeatMs);
    this.heartbeat.unref();
  }

  get isOpen(): boolean {
    return !this.closing && !this.closed;
  }

  send(text: string): void {
    if (!this.isOpen) return;
    this.writeFrame(OP_TEXT, Buffer.from(text, 'utf8'));
  }

  close(code = CLOSE_NORMAL): void {
    if (!this.isOpen) return;
    this.closing = true;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    this.writeFrame(OP_CLOSE, payload);
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 1000).unref();
  }

  /** Drops the connection without a close handshake. */
  terminate(): void {
    this.socket.destroy();
  }

  feed(chunk: Buffer): void {
    if (this.closed || this.closing) return;
    this.lastSeen = Date.now();
    this.buf = this.buf.length > 0 ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.isOpen && this.readFrame()) {
      // keep reading complete frames
    }
  }

  /** Reads one frame from the buffer. Returns false if more bytes are needed or the connection failed. */
  private readFrame(): boolean {
    const b = this.buf;
    if (b.length < 2) return false;
    const fin = (b[0]! & 0x80) !== 0;
    const opcode = b[0]! & 0x0f;
    if ((b[0]! & 0x70) !== 0) return this.fail(CLOSE_PROTOCOL_ERROR); // no extensions negotiated
    if ((b[1]! & 0x80) === 0) return this.fail(CLOSE_PROTOCOL_ERROR); // clients must mask

    let length = b[1]! & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (b.length < 4) return false;
      length = b.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (b.length < 10) return false;
      if (b.readUInt32BE(2) !== 0) return this.fail(CLOSE_TOO_BIG);
      length = b.readUInt32BE(6);
      offset = 10;
    }

    const isControl = opcode >= 0x8;
    if (isControl && (!fin || length > 125)) return this.fail(CLOSE_PROTOCOL_ERROR);
    if (!isControl && this.fragmentBytes + length > this.opts.maxPayload) return this.fail(CLOSE_TOO_BIG);
    if (b.length < offset + 4 + length) return false;

    const mask = b.subarray(offset, offset + 4);
    const payload = Buffer.from(b.subarray(offset + 4, offset + 4 + length));
    for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i & 3]!;
    this.buf = b.subarray(offset + 4 + length);

    switch (opcode) {
      case OP_TEXT:
      case OP_BINARY:
      case OP_CONTINUATION:
        return this.dataFrame(opcode, fin, payload);
      case OP_CLOSE: {
        // Answer with the client's code (or 1000) and finish.
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : CLOSE_NORMAL;
        this.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : CLOSE_NORMAL);
        return false;
      }
      case OP_PING:
        this.writeFrame(OP_PONG, payload);
        return true;
      case OP_PONG:
        return true;
      default:
        return this.fail(CLOSE_PROTOCOL_ERROR);
    }
  }

  private dataFrame(opcode: number, fin: boolean, payload: Buffer): boolean {
    if (opcode === OP_CONTINUATION) {
      if (!this.inFragmentedMessage) return this.fail(CLOSE_PROTOCOL_ERROR);
    } else {
      if (this.inFragmentedMessage) return this.fail(CLOSE_PROTOCOL_ERROR);
      if (opcode === OP_BINARY) return this.fail(CLOSE_UNSUPPORTED);
      this.inFragmentedMessage = true;
    }
    this.fragments.push(payload);
    this.fragmentBytes += payload.length;
    if (!fin) return true;

    const data = this.fragments.length === 1 ? this.fragments[0]! : Buffer.concat(this.fragments);
    this.fragments = [];
    this.fragmentBytes = 0;
    this.inFragmentedMessage = false;
    let text: string;
    try {
      text = WsConnection.utf8.decode(data);
    } catch {
      return this.fail(CLOSE_INVALID_DATA);
    }
    if (this.overLimit()) this.dropped++;
    else this.onMessage(text);
    return true;
  }

  /** Counts a message against the per-second limit. */
  private overLimit(): boolean {
    const now = Date.now();
    if (now - this.windowStart >= 1000) {
      this.windowStart = now;
      this.windowMessages = 0;
    }
    return ++this.windowMessages > this.opts.maxMessagesPerSecond;
  }

  private writeFrame(opcode: number, payload: Buffer): void {
    let header: Buffer;
    if (payload.length < 126) {
      header = Buffer.from([0x80 | opcode, payload.length]);
    } else if (payload.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeUInt32BE(0, 2);
      header.writeUInt32BE(payload.length, 6);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  private fail(code: number): false {
    this.close(code);
    return false;
  }

  private tick(): void {
    if (Date.now() - this.lastSeen > this.opts.idleTimeoutMs) {
      this.terminate();
      return;
    }
    if (this.isOpen) this.writeFrame(OP_PING, Buffer.alloc(0));
  }

  private finish(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    this.onClose();
  }
}
