// Server tests: HTTP routes, WebSocket handshake and framing, rooms, slots,
// host role and message relay. Uses Node's built-in WebSocket client.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { createApp, type App } from '../server/app.js';
import { setLogLevel } from '../server/log.js';

let app: App;
let base: string;

before(async () => {
  setLogLevel('warn');
  // The tests open many rooms from one address; the limits have their own tests (limits.test.ts).
  app = createApp({ publicUrl: '', phoneGraceMs: 150, tvGraceMs: 150, limits: { maxRoomsPerIp: 100, maxConnectionsPerIp: 100 } });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

after(() => {
  app.server.close();
  app.server.closeAllConnections();
});

type Msg = Record<string, unknown> & { t: string };

/** A WebSocket client that queues incoming messages so tests can await them in order. */
class Client {
  private readonly ws: WebSocket;
  private readonly queue: Msg[] = [];
  private waiters: (() => void)[] = [];
  readonly opened: Promise<void>;
  readonly closed: Promise<number>;

  constructor() {
    this.ws = new WebSocket(`ws://${base}/ws`);
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', () => reject(new Error('connection failed')));
    });
    this.closed = new Promise((resolve) => this.ws.addEventListener('close', (e) => resolve(e.code)));
    this.ws.addEventListener('message', (e) => {
      this.queue.push(JSON.parse(String(e.data)) as Msg);
      for (const w of this.waiters.splice(0)) w();
    });
  }

  send(msg: object | string): void {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  close(): void {
    this.ws.close();
  }

  /** Waits for the next message of the given type, skipping others. */
  async next(type: string, timeoutMs = 2000): Promise<Msg> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = this.queue.findIndex((m) => m.t === type);
      if (i >= 0) return this.queue.splice(i, 1)[0]!;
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

  /** Resolves true if no message of the type arrives within the time. */
  async none(type: string, ms = 150): Promise<boolean> {
    await new Promise((r) => setTimeout(r, ms));
    return !this.queue.some((m) => m.t === type);
  }

  /** Collects the four `player` messages of one TV update, by slot. */
  async players(): Promise<Msg[]> {
    const list: Msg[] = [];
    for (let i = 0; i < 4; i++) list.push(await this.next('player'));
    return list.sort((a, b) => Number(a.slot) - Number(b.slot));
  }
}

async function tv(): Promise<{ client: Client; code: string; token: string }> {
  const client = new Client();
  await client.opened;
  client.send({ t: 'create' });
  const created = await client.next('created');
  await client.players();
  return { client, code: String(created.code), token: String(created.token) };
}

async function phone(code: string, name: string, token?: string): Promise<{ client: Client; joined: Msg }> {
  const client = new Client();
  await client.opened;
  client.send({ t: 'join', code, name, token });
  const joined = await client.next('joined');
  return { client, joined };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('HTTP', () => {
  test('health check answers ok', async () => {
    const res = await fetch(`http://${base}/healthz`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'ok');
  });

  test('TV page, phone page and assets are served', async () => {
    for (const path of ['/', '/c/ABCD', '/c/abcd', '/client/tv/main.js', '/shared/protocol.js', '/assets/music/music.json']) {
      const res = await fetch(`http://${base}${path}`);
      assert.equal(res.status, 200, path);
    }
    assert.match((await fetch(`http://${base}/`)).headers.get('content-type') ?? '', /text\/html/);
  });

  test('server code and paths outside the folders are not served', async () => {
    for (const path of ['/server/main.js', '/dist/server/main.js', '/assets/%2e%2e/package.json', '/client/..%2f..%2fpackage.json', '/c/ABCDE']) {
      const res = await fetch(`http://${base}${path}`);
      assert.equal(res.status, 404, path);
    }
  });
});

describe('WebSocket', () => {
  test('a message over 1 KB closes the connection', async () => {
    const client = new Client();
    await client.opened;
    client.send(JSON.stringify({ t: 'create', pad: 'x'.repeat(2000) }));
    assert.equal(await client.closed, 1009);
  });

  test('a first message that is not create or join is refused', async () => {
    const client = new Client();
    await client.opened;
    client.send('not json');
    assert.equal((await client.next('error')).code, 'bad_request');
    await client.closed;
  });
});

describe('Rooms', () => {
  test('room codes are 4 letters without I and O', async () => {
    const { client, code } = await tv();
    assert.match(code, /^[A-HJ-NP-Z]{4}$/);
    client.close();
  });

  test('joining an unknown room fails', async () => {
    const client = new Client();
    await client.opened;
    client.send({ t: 'join', code: 'ZZZZ', name: 'X' });
    assert.equal((await client.next('error')).code, 'no_room');
  });

  test('phones join in order, the first is host, names are cleaned', async () => {
    const t = await tv();
    const p1 = await phone(t.code.toLowerCase(), 'anna!');
    assert.deepEqual([p1.joined.slot, p1.joined.isHost, p1.joined.name], [0, true, 'ANNA']);
    const players = await t.client.players();
    assert.deepEqual(players[0], { t: 'player', slot: 0, name: 'ANNA', connected: true, host: true });
    assert.equal(players[1]!.name, null);

    const p2 = await phone(t.code, 'averyveryLongName');
    assert.deepEqual([p2.joined.slot, p2.joined.isHost, p2.joined.name], [1, false, 'AVERYVER']);
    const p3 = await phone(t.code, '');
    assert.equal(p3.joined.name, 'P3');
    for (const c of [t.client, p1.client, p2.client, p3.client]) c.close();
  });

  test('a fifth phone is refused', async () => {
    const t = await tv();
    const phones = [];
    for (let i = 0; i < 4; i++) phones.push(await phone(t.code, `P${i}`));
    const fifth = new Client();
    await fifth.opened;
    fifth.send({ t: 'join', code: t.code, name: 'LATE' });
    assert.equal((await fifth.next('error')).code, 'room_full');
    for (const p of phones) p.client.close();
    t.client.close();
  });

  test('button input goes to the TV with the slot added; TV messages reach one or all phones', async () => {
    const t = await tv();
    const p1 = await phone(t.code, 'A');
    const p2 = await phone(t.code, 'B');
    p2.client.send({ t: 'in', b: 9, s: 1, slot: 0 }); // the server must overwrite slot
    assert.deepEqual(await t.client.next('in'), { t: 'in', b: 9, s: 1, slot: 1 });

    t.client.send({ t: 'st', to: 1, phase: 'lobby', lives: null, item: null, isHost: false });
    assert.equal((await p2.client.next('st')).to, 1);
    assert.ok(await p1.client.none('st'));

    t.client.send({ t: 'buzz', pattern: 100 });
    await p1.client.next('buzz');
    await p2.client.next('buzz');

    p1.client.send({ t: 'ping', ts: 42 });
    assert.deepEqual(await t.client.next('ping'), { t: 'ping', ts: 42, slot: 0 });
    for (const c of [t.client, p1.client, p2.client]) c.close();
  });

  test('only the host can send host messages', async () => {
    const t = await tv();
    const p1 = await phone(t.code, 'HOST');
    const p2 = await phone(t.code, 'GUEST');
    p2.client.send({ t: 'start' });
    assert.ok(await t.client.none('start'));
    p1.client.send({ t: 'start' });
    assert.equal((await t.client.next('start')).slot, 0);
    for (const c of [t.client, p1.client, p2.client]) c.close();
  });

  test('a phone that reconnects with its token gets its slot back', async () => {
    const t = await tv();
    const p1 = await phone(t.code, 'A');
    const p2 = await phone(t.code, 'B');
    await t.client.players();
    await t.client.players();
    p2.client.close();
    assert.equal((await t.client.players())[1]!.connected, false);

    const again = await phone(t.code, 'IGNORED', String(p2.joined.token));
    assert.deepEqual([again.joined.slot, again.joined.name], [1, 'B']);
    assert.equal((await t.client.players())[1]!.connected, true);
    for (const c of [t.client, p1.client, again.client]) c.close();
  });

  test('a second tab with the same token replaces the first', async () => {
    const t = await tv();
    const p1 = await phone(t.code, 'A');
    const copy = await phone(t.code, 'A', String(p1.joined.token));
    assert.equal(copy.joined.slot, 0);
    assert.equal((await p1.client.next('error')).code, 'replaced');
    for (const c of [t.client, copy.client]) c.close();
  });

  test('after the grace period the slot is freed and the next player becomes host', async () => {
    const t = await tv();
    const p1 = await phone(t.code, 'FIRST');
    const p2 = await phone(t.code, 'SECOND');
    await t.client.players();
    await t.client.players();
    p1.client.close();
    await t.client.players(); // disconnected
    const players = await t.client.players(); // released after 150 ms
    assert.equal(players[0]!.name, null);
    assert.equal(players[1]!.host, true);
    for (const c of [t.client, p2.client]) c.close();
  });

  test('a TV that reconnects in time gets its room and players back', async () => {
    const t = await tv();
    const p1 = await phone(t.code, 'A');
    t.client.close();
    await sleep(50);
    const again = new Client();
    await again.opened;
    again.send({ t: 'create', code: t.code, token: t.token });
    assert.equal((await again.next('created')).code, t.code);
    assert.equal((await again.players())[0]!.name, 'A');
    p1.client.send({ t: 'in', b: 1, s: 5 });
    assert.equal((await again.next('in')).b, 1);
    for (const c of [again, p1.client]) c.close();
  });

  test('a TV with a wrong token gets a new room', async () => {
    const t = await tv();
    const other = new Client();
    await other.opened;
    other.send({ t: 'create', code: t.code, token: 'wrong' });
    assert.notEqual((await other.next('created')).code, t.code);
    for (const c of [t.client, other]) c.close();
  });

  test('when the TV stays away, the room closes and phones are told', async () => {
    const t = await tv();
    const p1 = await phone(t.code, 'A');
    t.client.close();
    assert.equal((await p1.client.next('error')).code, 'room_closed');
    const late = new Client();
    await late.opened;
    late.send({ t: 'join', code: t.code, name: 'B' });
    assert.equal((await late.next('error')).code, 'no_room');
  });
});
