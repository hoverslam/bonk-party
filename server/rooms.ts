// Rooms, join codes, slots, the host role and message relay (DESIGN.md 12.3, 12.4).
// The server never runs the game: it only decides who is in which room and
// passes messages between the TV and the phones.

import { randomBytes, randomInt } from 'node:crypto';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  HOST_ONLY,
  PHONE_TO_TV,
  SLOT_COUNT,
  TV_TO_PHONE,
  cleanName,
  normalizeCode,
  type CreatedMsg,
  type ErrorCode,
  type ErrorMsg,
  type JoinedMsg,
  type PlayerMsg,
} from '../shared/protocol.js';
import { log } from './log.js';

/** One WebSocket connection, as seen by the room logic. */
export interface Peer {
  /** The visitor's internet address, for the per-address limits (12.5). */
  ip: string;
  send(msg: object): void;
  close(): void;
}

export interface RoomOptions {
  publicUrl: string;
  /** How long a disconnected phone keeps its slot. */
  phoneGraceMs: number;
  /** How long a room waits for its TV to come back. */
  tvGraceMs: number;
  /** Rooms at the same time, and rooms created from one address (12.5). */
  maxRooms: number;
  maxRoomsPerIp: number;
}

interface Slot {
  name: string;
  token: string;
  /** Join order. The occupied slot with the lowest order is the host. */
  order: number;
  peer: Peer | null;
  grace: NodeJS.Timeout | null;
}

interface Room {
  code: string;
  token: string;
  /** The address the room was created from. */
  ip: string;
  tv: Peer | null;
  tvGrace: NodeJS.Timeout | null;
  slots: (Slot | null)[];
  nextOrder: number;
}

type Binding = { room: Room; role: 'tv' } | { room: Room; role: 'phone'; slot: number };

type Msg = Record<string, unknown> & { t: string };

export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly bindings = new Map<Peer, Binding>();

  constructor(private readonly opts: RoomOptions) {}

  get roomCount(): number {
    return this.rooms.size;
  }

  /** Handles one text message from a connection. */
  handle(peer: Peer, text: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      msg = null;
    }
    const binding = this.bindings.get(peer);
    if (!isMsg(msg)) {
      if (!binding) this.reject(peer, 'bad_request');
      return;
    }
    if (!binding) {
      if (msg.t === 'create') this.create(peer, msg);
      else if (msg.t === 'join') this.join(peer, msg);
      else this.reject(peer, 'bad_request');
      return;
    }
    if (binding.role === 'tv') this.fromTv(binding.room, msg);
    else this.fromPhone(binding.room, binding.slot, msg);
  }

  /** Called when a connection closes. */
  disconnect(peer: Peer): void {
    const binding = this.bindings.get(peer);
    if (!binding) return;
    this.bindings.delete(peer);
    const { room } = binding;

    if (binding.role === 'tv') {
      if (room.tv !== peer) return;
      room.tv = null;
      log.info(`Room ${room.code}: TV disconnected`);
      room.tvGrace = setTimeout(() => this.closeRoom(room), this.opts.tvGraceMs);
      room.tvGrace.unref();
      return;
    }

    const slot = room.slots[binding.slot];
    if (!slot || slot.peer !== peer) return;
    slot.peer = null;
    log.info(`Room ${room.code}: P${binding.slot + 1} disconnected`);
    slot.grace = setTimeout(() => this.releaseSlot(room, binding.slot), this.opts.phoneGraceMs);
    slot.grace.unref();
    this.syncTv(room);
  }

  /** Stops all timers (for tests and shutdown). */
  shutdown(): void {
    for (const room of this.rooms.values()) {
      if (room.tvGrace) clearTimeout(room.tvGrace);
      for (const slot of room.slots) if (slot?.grace) clearTimeout(slot.grace);
    }
    this.rooms.clear();
    this.bindings.clear();
  }

  // --- TV ----------------------------------------------------------------------

  private create(peer: Peer, msg: Msg): void {
    // A TV that reconnects (page reload, network drop) takes its room back.
    const code = normalizeCode(msg.code);
    const existing = code ? this.rooms.get(code) : undefined;
    if (existing && typeof msg.token === 'string' && msg.token === existing.token) {
      if (existing.tvGrace) clearTimeout(existing.tvGrace);
      existing.tvGrace = null;
      if (existing.tv && existing.tv !== peer) this.kickPeer(existing.tv, 'replaced');
      existing.tv = peer;
      this.bindings.set(peer, { room: existing, role: 'tv' });
      log.info(`Room ${existing.code}: TV reconnected`);
      this.sendCreated(existing);
      this.syncTv(existing);
      return;
    }

    // A new room. Rooms that are running are never affected by the limits (12.5).
    if (this.rooms.size >= this.opts.maxRooms) {
      log.warn(`Refused a new room: ${this.rooms.size} rooms (MAX_ROOMS)`);
      return this.reject(peer, 'busy');
    }
    const fromIp = [...this.rooms.values()].filter((r) => r.ip === peer.ip).length;
    if (fromIp >= this.opts.maxRoomsPerIp) {
      log.warn(`Refused a new room for ${peer.ip}: it has ${fromIp} rooms (MAX_ROOMS_PER_IP)`);
      return this.reject(peer, 'too_many');
    }

    const room: Room = {
      code: this.newCode(),
      token: newToken(),
      ip: peer.ip,
      tv: peer,
      tvGrace: null,
      slots: Array.from({ length: SLOT_COUNT }, () => null),
      nextOrder: 0,
    };
    this.rooms.set(room.code, room);
    this.bindings.set(peer, { room, role: 'tv' });
    log.info(`Room ${room.code}: created (${this.rooms.size} rooms)`);
    this.sendCreated(room);
    this.syncTv(room);
  }

  private sendCreated(room: Room): void {
    const msg: CreatedMsg = { t: 'created', code: room.code, token: room.token, publicUrl: this.opts.publicUrl };
    room.tv?.send(msg);
  }

  private fromTv(room: Room, msg: Msg): void {
    if (!TV_TO_PHONE.includes(msg.t)) return;
    if (msg.to === undefined) {
      for (const slot of room.slots) slot?.peer?.send(msg);
      return;
    }
    if (typeof msg.to === 'number') room.slots[msg.to]?.peer?.send(msg);
  }

  /** Tells the TV the state of every slot. */
  private syncTv(room: Room): void {
    if (!room.tv) return;
    const host = hostSlot(room);
    room.slots.forEach((slot, i) => {
      const msg: PlayerMsg = { t: 'player', slot: i, name: slot?.name ?? null, connected: !!slot?.peer, host: i === host };
      room.tv!.send(msg);
    });
  }

  private closeRoom(room: Room): void {
    if (this.rooms.get(room.code) !== room) return;
    this.rooms.delete(room.code);
    for (const slot of room.slots) {
      if (!slot) continue;
      if (slot.grace) clearTimeout(slot.grace);
      if (slot.peer) this.kickPeer(slot.peer, 'room_closed');
    }
    log.info(`Room ${room.code}: closed (${this.rooms.size} rooms)`);
  }

  // --- Phones --------------------------------------------------------------------

  private join(peer: Peer, msg: Msg): void {
    const code = normalizeCode(msg.code);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return this.reject(peer, 'no_room');

    // A phone that reconnects (reload, network drop) takes its slot back.
    let index = typeof msg.token === 'string' ? room.slots.findIndex((s) => s?.token === msg.token) : -1;
    if (index >= 0) {
      const slot = room.slots[index]!;
      if (slot.grace) clearTimeout(slot.grace);
      slot.grace = null;
      if (slot.peer && slot.peer !== peer) this.kickPeer(slot.peer, 'replaced');
      slot.peer = peer;
      log.info(`Room ${room.code}: P${index + 1} ${slot.name} reconnected`);
    } else {
      index = room.slots.findIndex((s) => s === null);
      if (index < 0) return this.reject(peer, 'room_full');
      room.slots[index] = {
        name: cleanName(msg.name) || `P${index + 1}`,
        token: newToken(),
        order: room.nextOrder++,
        peer,
        grace: null,
      };
      log.info(`Room ${room.code}: P${index + 1} ${room.slots[index]!.name} joined`);
    }

    this.bindings.set(peer, { room, role: 'phone', slot: index });
    const slot = room.slots[index]!;
    const joined: JoinedMsg = { t: 'joined', slot: index, token: slot.token, isHost: hostSlot(room) === index, name: slot.name };
    peer.send(joined);
    this.syncTv(room);
  }

  private fromPhone(room: Room, slot: number, msg: Msg): void {
    if (!PHONE_TO_TV.includes(msg.t)) return;
    if (HOST_ONLY.includes(msg.t) && hostSlot(room) !== slot) return;
    room.tv?.send({ ...msg, slot });
  }

  private releaseSlot(room: Room, index: number): void {
    const slot = room.slots[index];
    if (!slot || slot.peer) return;
    room.slots[index] = null;
    log.info(`Room ${room.code}: P${index + 1} ${slot.name} left`);
    this.syncTv(room);
  }

  // --- Helpers -------------------------------------------------------------------

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  private reject(peer: Peer, code: ErrorCode): void {
    const msg: ErrorMsg = { t: 'error', code };
    peer.send(msg);
    peer.close();
  }

  /** Disconnects a peer that the room no longer uses, without treating it as a disconnect. */
  private kickPeer(peer: Peer, code: ErrorCode): void {
    this.bindings.delete(peer);
    this.reject(peer, code);
  }
}

function hostSlot(room: Room): number {
  let host = -1;
  room.slots.forEach((slot, i) => {
    if (slot && (host < 0 || slot.order < room.slots[host]!.order)) host = i;
  });
  return host;
}

function newToken(): string {
  return randomBytes(16).toString('base64url');
}

function isMsg(value: unknown): value is Msg {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as Msg).t === 'string';
}
