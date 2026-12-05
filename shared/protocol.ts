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

// --- Host settings (3.7) ----------------------------------------------------------

export type CpuPlayers = 'fill' | 'off';
export type OnOff = 'on' | 'off';
export type Difficulty = 'easy' | 'normal' | 'hard';
/** How often item boxes come back (5.1); 'off' removes them. */
export type PowerUpRate = 'off' | 'few' | 'normal' | 'many';

export interface Settings {
  /** 'random': a random level each round, or a level number '1'-'5'. */
  level: string;
  lives: number;
  roundsToWin: number;
  /** 'fill': bots take every slot no human has at the start of a round (6). */
  cpuPlayers: CpuPlayers;
  powerUps: PowerUpRate;
  difficulty: Difficulty;
  announcer: OnOff;
  music: OnOff;
  crunch: OnOff;
}

export const DEFAULT_SETTINGS: Settings = {
  level: 'random',
  lives: 5,
  roundsToWin: 2,
  cpuPlayers: 'fill',
  powerUps: 'normal',
  difficulty: 'normal',
  announcer: 'on',
  music: 'on',
  crunch: 'on',
};

/** The choices of every setting. */
export const SETTING_CHOICES: { [K in keyof Settings]: readonly Settings[K][] } = {
  level: ['random', '1', '2', '3', '4', '5'],
  lives: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  roundsToWin: [1, 2, 3, 5],
  cpuPlayers: ['fill', 'off'],
  powerUps: ['off', 'few', 'normal', 'many'],
  difficulty: ['easy', 'normal', 'hard'],
  announcer: ['on', 'off'],
  music: ['on', 'off'],
  crunch: ['on', 'off'],
};

/**
 * Applies one setting from a host's phone. Values arrive as text (from the phone's buttons);
 * anything that isn't one of the choices is ignored. Returns true if the setting changed.
 */
export function applySetting(settings: Settings, key: string, value: unknown): boolean {
  if (!Object.hasOwn(SETTING_CHOICES, key)) return false;
  const k = key as keyof typeof SETTING_CHOICES;
  const choice = (SETTING_CHOICES[k] as readonly (string | number)[]).find((c) => String(c) === String(value));
  if (choice === undefined || settings[k] === choice) return false;
  (settings as unknown as Record<string, string | number>)[k] = choice;
  return true;
}

export type Phase = 'lobby' | 'countdown' | 'play' | 'paused' | 'out' | 'results';

export type ErrorCode =
  | 'no_room' // join: no room with that code
  | 'room_full' // join: all 4 slots taken
  | 'room_closed' // the TV was gone for too long, the room was deleted
  | 'replaced' // the same TV or phone connected again from somewhere else
  | 'busy' // a server-wide limit is reached: rooms or connections (12.5)
  | 'too_many' // a per-address limit is reached: rooms or connections from one network (12.5)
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

/** Host only: change settings in the lobby. Only the fields that change, as text (see applySetting). */
export interface SettingsMsg {
  t: 'settings';
  slot: number;
  [setting: string]: unknown;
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
  /** To the host in the lobby: the level names, level 1 first. */
  options?: { levels: string[] };
  /** Joined during a match: plays from the next round on (6). */
  waiting?: boolean;
  /** With phase 'results' at the end of a match (3.1). */
  match?: MatchStats;
}

export interface MatchStats {
  /** The winner's name, or null when nobody won (the host ended the match on a tie). */
  winner: string | null;
  you: boolean;
  wins: number;
  kills: number;
  deaths: number;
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
