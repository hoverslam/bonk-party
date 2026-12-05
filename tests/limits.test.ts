// Server safety limits (DESIGN.md 12.5): connections in total and per address, rooms in total and per
// address, messages per second, and finding the visitor's address behind a proxy.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, test } from 'node:test';
import { createApp, type AppOptions } from '../server/app.js';
import { setLogLevel } from '../server/log.js';

setLogLevel('error');

type Msg = Record<string, unknown> & { t: string };

/** A small WebSocket client that collects messages; `from` is sent as X-Forwarded-For. */
class Client {
  readonly ws: WebSocket;
  readonly messages: Msg[] = [];
  readonly opened: Promise<void>;
  readonly closed: Promise<void>;
  private waiters: (() => void)[] = [];

  constructor(base: string, from?: string) {
    const init = from ? { headers: { 'X-Forwarded-For': from } } : undefined;
    this.ws = new (WebSocket as unknown as new (url: string, init?: object) => WebSocket)(`ws://${base}/ws`, init);
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', () => reject(new Error('connection failed')));
    });
    this.closed = new Promise((resolve) => this.ws.addEventListener('close', () => resolve()));
    this.ws.addEventListener('message', (e) => {
      this.messages.push(JSON.parse(String(e.data)) as Msg);
      for (const w of this.waiters.splice(0)) w();
    });
  }

  send(msg: object): void {
    this.ws.send(JSON.stringify(msg));
  }

  async next(type: string, timeoutMs = 2000): Promise<Msg> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = this.messages.findIndex((m) => m.t === type);
      if (i >= 0) return this.messages.splice(i, 1)[0]!;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for "${type}"`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

/** Runs a test against its own server with the given options. */
async function withServer(opts: Partial<AppOptions>, run: (base: string, clients: Client[]) => Promise<void>): Promise<void> {
  const app = createApp({ publicUrl: '', ...opts });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const clients: Client[] = [];
  try {
    await run(base, clients);
  } finally {
    for (const c of clients) c.ws.close();
    app.server.close();
    app.server.closeAllConnections();
  }
}

/** Opens a connection and returns it once open. */
async function connect(base: string, clients: Client[], from?: string): Promise<Client> {
  const c = new Client(base, from);
  clients.push(c);
  await c.opened;
  return c;
}

/** Opens a connection and expects it to be refused with this error. */
async function refused(base: string, clients: Client[], code: string, from?: string): Promise<void> {
  const c = await connect(base, clients, from);
  assert.equal((await c.next('error')).code, code);
  await c.closed;
}

async function createRoom(c: Client): Promise<Msg> {
  c.send({ t: 'create' });
  return c.next('created');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('connection limits', () => {
  test('MAX_CONNECTIONS: one more is told "busy"; when one closes, there is room again', async () => {
    await withServer({ limits: { maxConnections: 2 } }, async (base, clients) => {
      const a = await connect(base, clients, '10.0.0.1');
      await connect(base, clients, '10.0.0.2');
      await refused(base, clients, 'busy', '10.0.0.3');
      a.ws.close();
      await a.closed;
      await sleep(50);
      const c = await connect(base, clients, '10.0.0.3');
      assert.equal((await createRoom(c)).t, 'created');
    });
  });

  test('MAX_CONNECTIONS_PER_IP: counted per address, from the last X-Forwarded-For entry', async () => {
    await withServer({ limits: { maxConnectionsPerIp: 2 } }, async (base, clients) => {
      await connect(base, clients, '10.0.0.1');
      await connect(base, clients, '6.6.6.6, 10.0.0.1'); // the proxy appends the real address last
      await refused(base, clients, 'too_many', '10.0.0.1');
      await connect(base, clients, '10.0.0.2');
    });
  });

  test('TRUST_PROXY=false: X-Forwarded-For is ignored, so it cannot be used to get around the limit', async () => {
    await withServer({ trustProxy: false, limits: { maxConnectionsPerIp: 2 } }, async (base, clients) => {
      await connect(base, clients, '10.0.0.1');
      await connect(base, clients, '10.0.0.2');
      await refused(base, clients, 'too_many', '10.0.0.3');
    });
  });
});

describe('room limits', () => {
  test('MAX_ROOMS: the next TV is told "busy"; a TV coming back to its room is still let in', async () => {
    await withServer({ limits: { maxRooms: 2 } }, async (base, clients) => {
      const tv1 = await connect(base, clients, '10.0.0.1');
      const room = await createRoom(tv1);
      await createRoom(await connect(base, clients, '10.0.0.2'));
      const third = await connect(base, clients, '10.0.0.3');
      third.send({ t: 'create' });
      assert.equal((await third.next('error')).code, 'busy');

      // The first TV reloads: it takes its room back although the server is full.
      tv1.ws.close();
      await tv1.closed;
      const again = await connect(base, clients, '10.0.0.1');
      again.send({ t: 'create', code: room.code, token: room.token });
      assert.equal((await again.next('created')).code, room.code);
    });
  });

  test('MAX_ROOMS_PER_IP: a second room from the same network is refused, other networks are not', async () => {
    await withServer({ limits: { maxRoomsPerIp: 1 } }, async (base, clients) => {
      await createRoom(await connect(base, clients, '10.0.0.1'));
      const second = await connect(base, clients, '10.0.0.1');
      second.send({ t: 'create' });
      assert.equal((await second.next('error')).code, 'too_many');
      await createRoom(await connect(base, clients, '10.0.0.2'));
    });
  });
});

describe('message rate', () => {
  test('messages over the per-second limit are dropped; the next second they pass again', async () => {
    await withServer({ ws: { maxMessagesPerSecond: 10 } }, async (base, clients) => {
      const tv = await connect(base, clients);
      const room = await createRoom(tv);
      const phone = await connect(base, clients);
      phone.send({ t: 'join', code: room.code, name: 'A' }); // message 1 of this second
      await phone.next('joined');
      for (let i = 0; i < 30; i++) phone.send({ t: 'in', b: 0, s: i });
      await sleep(300);
      const passed = tv.messages.filter((m) => m.t === 'in').length;
      assert.ok(passed <= 9, `${passed} of 30 passed`);
      await sleep(1000);
      phone.send({ t: 'in', b: 1, s: 99 });
      await sleep(100);
      assert.ok(tv.messages.some((m) => m.t === 'in' && m.s === 99), 'passes again after a second');
    });
  });
});
