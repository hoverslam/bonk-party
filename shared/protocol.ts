// Messages between TV, server and phones (DESIGN.md 12.4).
// Used by all three parts, so it must not use Node or browser APIs.

export const SLOT_COUNT = 4;

/** Button bitmask sent in `in` messages. */
export const Button = {
  Left: 1,
  Right: 2,
  Down: 4,
  Jump: 8,
  Action: 16,
} as const;
export const BUTTON_MASK = 31;

/** Room codes: 4 letters, without I and O. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 4;
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** Names are limited to what the TV's pixel font can draw (11.4). */
export const NAME_MAX = 8;

export function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, NAME_MAX);
}

/** Host settings (3.7). More come with the match flow (M7). */
export type CpuPlayers = 'fill' | 'off';
export interface Settings {
  /** 'fill': bots take every slot no human has at the start of a round (6). */
  cpuPlayers: CpuPlayers;
}
export const DEFAULT_SETTINGS: Settings = { cpuPlayers: 'fill' };

export type Phase = 'lobby' | 'countdown' | 'play' | 'paused' | 'out' | 'results';

export type ErrorCode =
  | 'no_room' // join: no room with that code
  | 'room_full' // join: all 4 slots taken
  | 'room_closed' // the TV was gone for too long, the room was deleted
  | 'replaced' // the same TV or phone connected again from somewhere else
  | 'bad_request';

// --- Server -> TV / phone -----------------------------------------------------

export interface CreatedMsg {
  t: 'created';
  code: string;
  /** Lets the TV take its room back after a reload (12.3). */
  token: string;
  /** PUBLIC_URL, or '' to build the join link from the TV page's own address. */
  publicUrl: string;
}

export interface PlayerMsg {
  t: 'player';
  slot: number;
  /** null: the slot is free. */
  name: string | null;
  connected: boolean;
  host: boolean;
}

export interface JoinedMsg {
  t: 'joined';
  slot: number;
  token: string;
  isHost: boolean;
  name: string;
}

export interface ErrorMsg {
  t: 'error';
  code: ErrorCode;
}

// --- TV -> server, phone -> server --------------------------------------------

export interface CreateMsg {
  t: 'create';
  /** Both set when the TV reconnects to its room. */
  code?: string;
  token?: string;
}

export interface JoinMsg {
  t: 'join';
  code: string;
  name: string;
  /** Set when a phone reconnects to its slot. */
  token?: string;
}

// --- Phone -> TV (the server adds `slot`) ---------------------------------------

export interface InputMsg {
  t: 'in';
  /** Button bitmask, see Button. */
  b: number;
  /** Sequence number. */
  s: number;
  slot: number;
}

export interface PingMsg {
  t: 'ping';
  ts: number;
  slot: number;
}

/** Host only: change settings in the lobby. Only the fields that change. */
export interface SettingsMsg {
  t: 'settings';
  cpuPlayers?: CpuPlayers;
  slot: number;
}

// --- TV -> phone (`to` picks one phone, no `to` means every phone) ---------------

export interface StateMsg {
  t: 'st';
  to?: number;
  phase: Phase;
  lives: number | null;
  item: string | null;
  isHost: boolean;
  /** Dead and waiting to respawn: the phone flashes red and shows "Respawning…" (10.1). */
  dead?: boolean;
  /** With phase 'results': this player's round (11.4). */
  stats?: RoundStats;
  /** In the lobby: the current settings, and whether Start can be pressed (11.4). */
  settings?: Settings;
  canStart?: boolean;
}

export interface RoundStats {
  result: 'win' | 'lose' | 'draw';
  kills: number;
  deaths: number;
  bestStreak: number;
}

export interface BuzzMsg {
  t: 'buzz';
  to?: number;
  pattern: number | number[];
}

export interface PongMsg {
  t: 'pong';
  to?: number;
  ts: number;
}

/** Phone messages only the host may send. The server drops them from anyone else. */
export const HOST_ONLY: readonly string[] = ['settings', 'start', 'kick', 'pause', 'resume', 'end'];
/** Phone messages the server passes on to the TV. */
export const PHONE_TO_TV: readonly string[] = ['in', 'ping', ...HOST_ONLY];
/** TV messages the server passes on to phones. */
export const TV_TO_PHONE: readonly string[] = ['st', 'buzz', 'pong'];
