// TV page: creates the room, shows the start and lobby screens, and runs the matches.

import { Bots } from '../../shared/bots.js';
import { RULES, addPlayer, createWorld, playersOf, stepWorld, type GameEvent, type World } from '../../shared/game.js';
import { DEFAULT_STREAKS, Streaks, type StreakConfig } from '../../shared/streaks.js';
import { POWER_UPS, type PowerUp } from '../../shared/items.js';
import { parseLevel, type Level, type LevelData } from '../../shared/level.js';
import { UPDATES_PER_SECOND, type Input } from '../../shared/physics.js';
import {
  BUTTON_MASK,
  Button,
  DEFAULT_SETTINGS,
  SLOT_COUNT,
  applySetting,
  type BuzzMsg,
  type CreatedMsg,
  type ErrorMsg,
  type InputMsg,
  type PingMsg,
  type PlayerMsg,
  type PongMsg,
  type PowerUpRate,
  type Settings,
  type SettingsMsg,
  type StateMsg,
} from '../../shared/protocol.js';
import { ASSETS } from '../common/assets.js';
import { Connection } from '../common/socket.js';
import { drawArena, loadArena, type ArenaGfx, type CharacterSheets, type Sprites } from './arena.js';
import { loadImage, loadManifest, loadSheet, spriteUrl, type Manifest, type Sheet } from './assets.js';
import { Announcer } from './announcer.js';
import { Audio } from './audio.js';
import { Effects } from './effects.js';
import { PixelFont } from './font.js';
import { drawHud, drawMatchResults, drawPaused, drawResults } from './hud.js';
import { Inputs } from './input.js';
import { renderQr } from './qr.js';
import { QR_AREA, drawLobby, drawStart, type SlotView } from './screens.js';
import { drawScanlines } from './theme.js';
import { setupStage } from './stage.js';

type HostMsg = { t: 'start' | 'pause' | 'resume' | 'end'; slot: number };
type ServerMsg = CreatedMsg | PlayerMsg | InputMsg | PingMsg | ErrorMsg | SettingsMsg | HostMsg;

const canvas = document.getElementById('screen') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
ctx.imageSmoothingEnabled = false;
const overlay = document.getElementById('overlay')!;
const hintEl = document.getElementById('hint')!;
const statusEl = document.getElementById('status')!;
setupStage(document.getElementById('stage')!, overlay);

// The room survives a page reload: the server keeps it for 60 s (12.3).
const ROOM_KEY = 'bonk-party:tv-room';
const RESULTS_MS = 5000; // 3.1
const MATCH_RESULTS_MS = 10000;
/** All humans gone for this long during a match: back to the lobby (3.1, 12.3). */
const NO_HUMANS_MS = 30000;
const LEVEL_COUNT = 5;
/** Power-ups setting (5.1): how long a broken box takes to come back; Off removes the boxes. */
const BOX_RESPAWN: Record<PowerUpRate, number | null> = { off: null, few: 30 * 60, normal: 15 * 60, many: 8 * 60 };
const BUZZ_DEATH = 250;
const BUZZ_KILL = 60;

const state = {
  screen: 'start' as 'start' | 'lobby' | 'game',
  code: '',
  qr: null as HTMLCanvasElement | null,
  slots: Array.from({ length: SLOT_COUNT }, (): SlotView => ({ name: null, keyboard: false, connected: false, host: false, buttons: 0, facingLeft: false })),
  settings: { ...DEFAULT_SETTINGS } as Settings,
  levelNames: [] as string[],
};

/** A match (3.1): rounds until someone has enough round wins, or the host ends it. */
interface Match {
  /** Per slot: round wins, and kills and deaths over all rounds. */
  wins: number[];
  kills: number[];
  deaths: number[];
  /** Slots that played at least one round. */
  played: boolean[];
  /** The last round's level (1-5), so Random doesn't pick it twice in a row. */
  lastLevel: number;
  /** Set when the match is over: its results show until `until`. */
  over: { winner: number | null; until: number } | null;
  /** performance.now() since no human has been connected, or null. */
  noHumansSince: number | null;
}

/** The round being played. */
interface Game {
  world: World;
  arena: ArenaGfx;
  /**
   * Per slot, the phone player who started the round in it; null for a keyboard player.
   * A phone that joins during the round waits for the next one (DESIGN.md 6).
   */
  owners: (string | null)[];
  /** Slots whose phone player left during the round: the character stands still. */
  abandoned: boolean[];
  /** Slots played by CPU players (6), and the bots playing them. */
  cpu: boolean[];
  bots: Bots | null;
  /** performance.now() when the results screen ends; 0 while playing. */
  resultsUntil: number;
  streaks: Streaks;
  /** Paused by the host (3.1). */
  paused: boolean;
  /** The round's wins, kills and deaths are added to the match. */
  counted: boolean;
}

let match: Match | null = null;
let game: Game | null = null;
let levels: Promise<Level[]> | null = null;
let manifest: Manifest | null = null;
const inputs = new Inputs();
inputs.onKeyboardPlayer = () => {
  if (state.screen === 'lobby') sendStates(); // a keyboard player counts for Start
};
const effects = new Effects();
const audio = new Audio();
let streakConfig: StreakConfig = DEFAULT_STREAKS;
const announcer = new Announcer(audio, (slot) => displayName(slot));

/** For browser tests (DESIGN.md 15): look at the running game from the outside. */
(window as unknown as { bonkParty: object }).bonkParty = {
  get game() {
    return game;
  },
  get screen() {
    return state.screen;
  },
  get code() {
    return state.code;
  },
  get match() {
    return match;
  },
  get settings() {
    return state.settings;
  },
  get slots() {
    return state.slots;
  },
  audio,
};

// --- Connection --------------------------------------------------------------------------

const conn = new Connection<ServerMsg>({
  onOpen() {
    statusEl.hidden = true;
    let saved: { code?: string; token?: string } = {};
    try {
      saved = JSON.parse(sessionStorage.getItem(ROOM_KEY) ?? '{}');
    } catch {
      // start a new room
    }
    conn.send({ t: 'create', code: saved.code, token: saved.token });
  },
  onMessage: handleMessage,
  onClose() {
    statusEl.textContent = state.code ? 'Reconnecting…' : 'Connecting…';
    statusEl.hidden = false;
    for (let slot = 0; slot < SLOT_COUNT; slot++) inputs.setPhone(slot, 0);
  },
});

const TV_ERRORS: Partial<Record<string, string>> = {
  replaced: 'This game was opened on another screen.',
  busy: 'Server busy, try again later. Trying again in 30 seconds…',
  too_many: 'Too many games from your network. Trying again in 30 seconds…',
};
const LIMIT_RETRY_MS = 30_000;

function handleMessage(msg: ServerMsg): void {
  switch (msg.t) {
    case 'created':
      onCreated(msg);
      break;
    case 'player':
      onPlayer(msg);
      break;
    case 'in':
      if (phoneControls(msg.slot) && typeof msg.b === 'number') inputs.setPhone(msg.slot, msg.b & BUTTON_MASK);
      break;
    case 'ping': {
      const pong: PongMsg = { t: 'pong', to: msg.slot, ts: msg.ts };
      conn.send(pong);
      break;
    }
    case 'start':
      if (state.screen === 'lobby') void startMatch();
      break;
    case 'pause':
      pause();
      break;
    case 'resume':
      resume();
      break;
    case 'end':
      endMatch();
      break;
    case 'settings':
      onSettings(msg);
      break;
    case 'error':
      // 'replaced': this room was opened in another tab. Stop, so the two don't keep taking it from each other.
      conn.stop();
      statusEl.textContent = TV_ERRORS[msg.code] ?? `Server error: ${msg.code}`;
      statusEl.hidden = false;
      // A server limit (12.5): the TV has no one to press a button, so it tries again by itself.
      if (msg.code === 'busy' || msg.code === 'too_many') setTimeout(() => conn.start(), LIMIT_RETRY_MS);
      break;
  }
}

function onCreated(msg: CreatedMsg): void {
  sessionStorage.setItem(ROOM_KEY, JSON.stringify({ code: msg.code, token: msg.token }));
  if (msg.code !== state.code) {
    // A new room (first start, or the old one expired): every slot starts empty.
    for (const slot of state.slots) Object.assign(slot, { name: null, connected: false, host: false, buttons: 0 });
  }
  state.code = msg.code;
  const base = msg.publicUrl || location.origin;
  state.qr = renderQr(`${base}/c/${msg.code}`);

  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(location.hostname);
  hintEl.textContent =
    local && !msg.publicUrl
      ? "Phones can't open “localhost”. Open this page with the computer's network address (for example http://192.168.1.20:8080) or set PUBLIC_URL."
      : '';
  updateOverlay();
}

function onPlayer(msg: PlayerMsg): void {
  const slot = state.slots[msg.slot];
  if (!slot) return;
  // Joins and leaves get a sound on the TV (9.1).
  if (slot.name === null && msg.name !== null) audio.play('playerJoins');
  else if (slot.name !== null && msg.name === null) audio.play('playerLeaves');
  slot.name = msg.name;
  slot.connected = msg.connected;
  slot.host = msg.host;
  if (!msg.connected) inputs.setPhone(msg.slot, 0); // a disconnected player's character stands still (12.3)
  if (game && game.owners[msg.slot] !== null && game.world.players[msg.slot] && msg.name !== game.owners[msg.slot]) {
    game.abandoned[msg.slot] = true;
  }
  if (state.screen === 'lobby') sendStates(); // who can start may have changed
  else if (msg.name !== null && msg.connected) sendState(msg.slot);
}

/** The host changed a setting on their phone (3.7). Settings only change in the lobby. */
function onSettings(msg: SettingsMsg): void {
  if (state.screen !== 'lobby') return;
  let changed = false;
  for (const [key, value] of Object.entries(msg)) {
    if (key !== 't' && key !== 'slot') changed = applySetting(state.settings, key, value) || changed;
  }
  if (!changed) return;
  applySettings();
  audio.play('settingChanged');
  sendStates();
}

/** The settings that take effect right away: announcer, music, screen crunch. */
function applySettings(): void {
  const s = state.settings;
  announcer.muted = s.announcer === 'off';
  audio.setMusicOn(s.music === 'on');
  effects.crunchEnabled = s.crunch === 'on';
}

/** Slots with a human: a phone, or a keyboard player (10.3). */
function humanSlots(): number[] {
  return state.slots.flatMap((s, slot) => (s.name !== null || inputs.keyboardSlots.has(slot) ? [slot] : []));
}

/**
 * A round needs at least 2 players: with CPU players on, one human is enough, bots fill the rest;
 * with them off, two humans are needed (6). Bots never play without a human.
 */
function canStart(): boolean {
  const humans = humanSlots().length;
  return humans >= 1 && (state.settings.cpuPlayers === 'fill' || humans >= 2);
}

/** True if the phone in this slot controls the character in it. */
function phoneControls(slot: number): boolean {
  if (state.slots[slot]?.name == null) return false;
  if (!game) return true;
  return game.owners[slot] !== null && game.owners[slot] === state.slots[slot]!.name && !game.abandoned[slot];
}

/** Player names for the HUD and results: the phone name, CPU for bots, or P1/P2 for keyboard players. */
function names(): string[] {
  return state.slots.map((_, slot) => (game?.cpu[slot] ? 'CPU' : (game?.owners[slot] ?? `P${slot + 1}`)));
}

/** A player's name for the arena: bots are all CPU, so they get their slot too ("P2 CPU"). */
function displayName(slot: number): string {
  const name = names()[slot] ?? '';
  return name === 'CPU' ? `P${slot + 1} CPU` : name;
}

function sendState(slot: number): void {
  const info = state.slots[slot];
  if (!info || info.name === null) return;
  const st: StateMsg = { t: 'st', to: slot, phase: 'lobby', lives: null, item: null, isHost: info.host };
  if (state.screen !== 'game') {
    st.settings = state.settings;
    st.canStart = canStart();
    if (info.host) st.options = { levels: state.levelNames };
  }
  const p = game?.world.players[slot];
  if (match?.over) {
    // Match results (3.1).
    const winner = match.over.winner;
    st.phase = 'results';
    st.match = {
      winner: winner === null ? null : displayName(winner),
      you: winner === slot && phoneControls(slot),
      wins: match.wins[slot] ?? 0,
      kills: match.kills[slot] ?? 0,
      deaths: match.deaths[slot] ?? 0,
    };
  } else if (game && !(p && phoneControls(slot))) {
    // Joined during the round: plays from the next one (6).
    st.waiting = true;
    if (game.paused) st.phase = 'paused';
  } else if (game && p) {
    st.lives = p.lives;
    // The stored power-up for the top bar (10.1), with the shots left.
    if (p.item) st.item = p.uses > 1 ? `${POWER_UPS[p.item].label} ×${p.uses}` : POWER_UPS[p.item].label;
    if (game.resultsUntil) {
      st.phase = 'results';
      const winner = game.world.round.winner;
      st.stats = {
        result: winner === null ? 'draw' : winner === slot ? 'win' : 'lose',
        kills: p.kills,
        deaths: p.deaths,
        bestStreak: p.bestStreak,
      };
    } else if (game.paused) {
      st.phase = 'paused';
    } else if (game.world.round.phase === 'countdown') {
      st.phase = 'countdown';
    } else {
      st.phase = p.lives === 0 ? 'out' : 'play';
      st.dead = p.state === 'dead' || (p.state === 'appearing' && p.deaths > 0);
    }
  }
  conn.send(st);
}

function sendStates(): void {
  for (let slot = 0; slot < SLOT_COUNT; slot++) sendState(slot);
}

function buzz(slot: number, pattern: number): void {
  if (!phoneControls(slot)) return;
  const msg: BuzzMsg = { t: 'buzz', to: slot, pattern };
  conn.send(msg);
}

function updateOverlay(): void {
  const lobby = state.screen === 'lobby';
  hintEl.hidden = !lobby || !hintEl.textContent;
}

// --- Screens -----------------------------------------------------------------------------

/** Start screen: one OK press unlocks sound and goes fullscreen (9.3, 13.5). */
function pressOk(): void {
  if (state.screen !== 'start') return;
  unlockFromGesture();
  setScreen('lobby');
}

let fullscreenDone = false;

/**
 * Sound and fullscreen are only allowed inside a user gesture (9.3). Called from click and keydown
 * handlers: a touch only counts when the finger lifts, so pointerdown would be refused on tablets.
 */
function unlockFromGesture(): void {
  audio.unlock();
  if (fullscreenDone || document.fullscreenElement) return;
  const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
  const request = root.requestFullscreen?.bind(root) ?? root.webkitRequestFullscreen?.bind(root);
  Promise.resolve(request?.()).then(
    () => (fullscreenDone = true),
    () => {},
  );
}

/** If the OK press didn't manage it, every later tap, click or key press tries again until it works. */
function retryUnlock(): void {
  if (state.screen !== 'start' && (!audio.unlocked || !fullscreenDone)) unlockFromGesture();
}

let loadingGame = false;

/** All five levels, loaded once (7.2). */
function loadLevels(): Promise<Level[]> {
  levels ??= Promise.all(
    Array.from({ length: LEVEL_COUNT }, async (_, i) => {
      const res = await fetch(`${ASSETS}levels/level${i + 1}.json`);
      if (!res.ok) throw new Error(`Could not load level ${i + 1} (${res.status})`);
      return parseLevel((await res.json()) as LevelData);
    }),
  ).catch((err: unknown) => {
    levels = null; // try again next time
    throw err;
  });
  return levels;
}

/** Start in the lobby: a new match (3.1). */
async function startMatch(): Promise<void> {
  if (!manifest || loadingGame || match || !canStart()) return;
  const none = () => Array.from({ length: SLOT_COUNT }, () => 0);
  match = { wins: none(), kills: none(), deaths: none(), played: none().map(() => false), lastLevel: 0, over: null, noHumansSince: null };
  await startRound();
}

/** The level of the next round: the chosen one, or a random one that isn't the last round's. */
function chooseLevel(m: Match): number {
  const chosen = Number(state.settings.level);
  if (chosen >= 1 && chosen <= LEVEL_COUNT) return chosen;
  const others = Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1).filter((n) => n !== m.lastLevel);
  return others[Math.floor(Math.random() * others.length)]!;
}

async function startRound(): Promise<void> {
  const m = match;
  if (!manifest || !m || loadingGame) return;
  loadingGame = true;
  try {
    const all = await loadLevels();
    const n = chooseLevel(m);
    const level = all[n - 1]!;
    const arena = await loadArena(manifest, level);
    if (match !== m) return; // the match ended while loading
    const s = state.settings;
    const world = createWorld(level, { countdown: RULES.countdownTicks, lives: s.lives, boxRespawnTicks: BOX_RESPAWN[s.powerUps] });
    const humans = humanSlots();
    const owners: (string | null)[] = [];
    const cpu: boolean[] = [];
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      owners.push(state.slots[slot]!.name);
      cpu.push(!humans.includes(slot) && s.cpuPlayers === 'fill');
      if (humans.includes(slot) || cpu[slot]) addPlayer(world, slot);
      inputs.take(slot); // forget Jump presses made before the round
    }
    if (humans.length === 0 || playersOf(world).length < 2) {
      // Not enough players left for another round (CPU players off): the match is over.
      setScreen('lobby');
      return;
    }
    for (const p of playersOf(world)) m.played[p.slot] = true;
    m.lastLevel = n;
    const cpuSlots = cpu.flatMap((isCpu, slot) => (isCpu ? [slot] : []));
    const bots = cpuSlots.length > 0 ? new Bots(level, cpuSlots, s.difficulty) : null;
    effects.reset();
    announcer.reset();
    game = { world, arena, owners, abandoned: owners.map(() => false), cpu, bots, resultsUntil: 0, streaks: new Streaks(streakConfig), paused: false, counted: false };
    if (state.screen !== 'game') setScreen('game');
    else sendStates();
    // The level's track starts with the countdown; when someone is one win from the match, the deciding track (9.2).
    const deciding = s.roundsToWin > 1 && m.wins.some((w) => w === s.roundsToWin - 1);
    audio.music(deciding ? 'deciding' : level.data.music);
  } catch (err) {
    showError(err);
    setScreen('lobby');
  } finally {
    loadingGame = false;
  }
}

/** Adds the round's wins, kills and deaths to the match (once). */
function countRound(g: Game, m: Match): void {
  if (g.counted) return;
  g.counted = true;
  const winner = g.world.round.winner;
  if (g.world.round.phase === 'over' && winner !== null) m.wins[winner]!++;
  for (const p of playersOf(g.world)) {
    m.kills[p.slot]! += p.kills;
    m.deaths[p.slot]! += p.deaths;
  }
}

/** After the round results: the next round, or the match results if someone has enough wins. */
function afterRound(m: Match): void {
  const most = Math.max(...m.wins);
  if (most >= state.settings.roundsToWin) showMatchResults(m, m.wins.indexOf(most));
  else void startRound();
}

function showMatchResults(m: Match, winner: number | null): void {
  m.over = { winner, until: performance.now() + MATCH_RESULTS_MS };
  if (game) game.paused = false;
  announcer.reset();
  if (winner !== null) {
    effects.startConfetti();
    announcer.add([{ event: 'match_win', slot: winner }]);
  }
  audio.music('ending');
  sendStates();
}

/** Host: pause during a round (3.1). Not while the round's results are coming. */
function pause(): void {
  const g = game;
  if (!g || !match || match.over || g.resultsUntil || g.paused) return;
  if (g.world.round.phase !== 'countdown' && g.world.round.phase !== 'playing') return;
  g.paused = true;
  sendStates();
}

/** Host: resume. A "3, 2, 1" countdown runs before play continues (3.1). */
function resume(): void {
  const g = game;
  if (!g?.paused) return;
  g.paused = false;
  g.world.round.phase = 'countdown';
  g.world.round.countdown = RULES.countdownTicks;
  announcer.reset();
  sendStates();
}

/** Host: end the match from the pause screen. The results so far are shown (3.1). */
function endMatch(): void {
  const g = game;
  const m = match;
  if (!g?.paused || !m || m.over) return;
  countRound(g, m);
  // The leader wins, unless there's a tie for the most round wins.
  const most = Math.max(...m.wins);
  const leaders = m.wins.flatMap((w, slot) => (w === most ? [slot] : []));
  showMatchResults(m, most > 0 && leaders.length === 1 ? leaders[0]! : null);
}

/** All humans gone for 30 s during a match: it ends and the TV returns to the lobby (3.1). */
function checkHumans(m: Match, now: number): void {
  const anyone = state.slots.some((s) => s.name !== null && s.connected) || inputs.keyboardSlots.size > 0;
  if (anyone) m.noHumansSince = null;
  else if (m.noHumansSince === null) m.noHumansSince = now;
  else if (now - m.noHumansSince >= NO_HUMANS_MS) setScreen('lobby');
}

function setScreen(screen: typeof state.screen): void {
  state.screen = screen;
  if (screen !== 'game') {
    game = null;
    match = null;
    announcer.reset();
    effects.reset();
  }
  if (screen === 'lobby') audio.music('lobby');
  updateOverlay();
  sendStates();
}

window.addEventListener('keydown', retryUnlock);
window.addEventListener('click', retryUnlock);
window.addEventListener('keydown', (e) => {
  // Fire TV remote OK arrives as Enter; some remotes send keyCode 23 (DPAD_CENTER).
  const ok = e.key === 'Enter' || e.keyCode === 23;
  if (state.screen === 'start' && (ok || e.key === ' ')) {
    e.preventDefault();
    pressOk();
  } else if (state.screen === 'lobby' && ok) {
    // Keyboard testing (10.3): Enter starts, Escape pauses and resumes, Q ends the match while paused.
    void startMatch();
  } else if (state.screen === 'game' && e.key === 'Escape') {
    if (game?.paused) resume();
    else pause();
  } else if (state.screen === 'game' && e.key.toLowerCase() === 'q') {
    endMatch();
  }
});
// A click, not pointerdown: browsers only count a touch as a gesture once the finger lifts (9.3).
window.addEventListener('click', pressOk);

// --- Game updates ------------------------------------------------------------------------

const IDLE: Input = { held: 0, jumpPressed: false };

function updateGame(g: Game): void {
  const { world } = g;
  const frame = state.slots.map((_, slot) => {
    const input = inputs.take(slot);
    // A character whose phone player left stands still; keyboard players keep their keys.
    return g.abandoned[slot] && !inputs.keyboardSlots.has(slot) ? IDLE : input;
  });
  g.bots?.update(world, frame);
  stepWorld(world, frame);
  effects.update(world);
  for (const e of world.events) playSound(e);
  announcer.add(g.streaks.update(world));
  if (world.events.some((e) => e.type === 'roundOver')) audio.fadeOutMusic(); // under the whistle and fanfare (9.2)

  // Tell the phones what happened to them (10.1): vibrate, lives, dead or out.
  const changed = new Set<number>();
  for (const e of world.events) {
    if (e.type === 'death') {
      buzz(e.slot, BUZZ_DEATH);
      changed.add(e.slot);
      if (e.killer !== null) buzz(e.killer, BUZZ_KILL);
    } else if (e.type === 'spawn' || e.type === 'appear' || e.type === 'pickup' || e.type === 'use') {
      changed.add(e.slot);
    } else if (e.type === 'countdown' && (e.n === 3 || e.n === 0)) {
      for (let slot = 0; slot < SLOT_COUNT; slot++) changed.add(slot);
    }
  }
  if (world.round.phase === 'over' && !g.resultsUntil) {
    g.resultsUntil = performance.now() + RESULTS_MS;
    if (match) countRound(g, match);
    for (let slot = 0; slot < SLOT_COUNT; slot++) changed.add(slot);
  }
  for (const slot of changed) sendState(slot);
}

/** The sound effect for a game event (9.1). */
function playSound(e: GameEvent): void {
  switch (e.type) {
    case 'jump':
    case 'doubleJump':
    case 'stomp':
    case 'boxHit':
      audio.play(e.type);
      break;
    case 'bounce':
      audio.play('stomp');
      break;
    case 'death':
      audio.play(e.final ? 'outOfLives' : e.cause === 'hazard' ? 'hazardDeath' : 'death');
      break;
    case 'trampoline':
    case 'platformFalls':
      audio.play(e.type);
      break;
    case 'appear':
      audio.play('spawn');
      break;
    case 'boxBreak':
      audio.play('powerupAppears');
      break;
    case 'pickup':
      audio.play(e.kind === 'life' ? 'extraLife' : e.kind === 'star' ? 'invincibility' : 'powerupCollected');
      break;
    case 'use':
      audio.play(e.kind === 'spikedBall' ? 'throw' : e.kind);
      break;
    case 'stun':
      audio.play('stunned');
      break;
    case 'shieldBreak':
      audio.play('shieldBreaks');
      break;
    case 'roundOver':
      audio.play('roundOver');
      break;
  }
}

// --- Main loop -----------------------------------------------------------------------------

/** The look of each power-up (5.2). */
const POWER_UP_SPRITES: Record<PowerUp, string> = {
  life: 'fruitCherries',
  star: 'fruitPineapple',
  doubleJump: 'fruitKiwi',
  shield: 'fruitMelon',
  fireball: 'fruitOrange',
  spikedBall: 'spikedBall',
  pow: 'fruitStrawberry',
};

async function loadSprites(m: Manifest): Promise<Sprites & { background: HTMLImageElement; confetti: Sheet; fps: number }> {
  const sheet = (name: string) => loadSheet(m, m.sprites[name]!);
  const kinds = Object.keys(POWER_UP_SPRITES) as PowerUp[];
  const [white, black, background, characters, appearing, disappearing, boxIdle, boxHit, boxBreak, collected, powerUpSheets, traps] = await Promise.all([
    loadImage(spriteUrl(m, m.font.white)),
    loadImage(spriteUrl(m, m.font.black)),
    loadImage(spriteUrl(m, m.backgrounds.Gray!)),
    Promise.all(
      m.characters.map(async (c): Promise<CharacterSheets> => {
        const a = m.characterAnimations;
        const defs = [a.idle, a.run, a.jump, a.fall, a.doubleJump, a.hit];
        const [idle, run, jump, fall, doubleJump, hit] = await Promise.all(defs.map((def) => loadSheet(m, def, c.folder)));
        return { idle: idle!, run: run!, jump: jump!, fall: fall!, doubleJump: doubleJump!, hit: hit! };
      }),
    ),
    sheet('appearing'),
    sheet('disappearing'),
    sheet('boxIdle'),
    sheet('boxHit'),
    sheet('boxBreak'),
    sheet('collected'),
    Promise.all(kinds.map((k) => sheet(POWER_UP_SPRITES[k]))),
    Promise.all(['saw', 'trampolineIdle', 'trampolineJump', 'fallingPlatformOn', 'fallingPlatformOff', 'confetti'].map(sheet)),
  ]);
  const [saw, trampolineIdle, trampolineJump, fallingOn, fallingOff, confetti] = traps as [Sheet, Sheet, Sheet, Sheet, Sheet, Sheet];
  const powerUps = Object.fromEntries(kinds.map((k, i) => [k, powerUpSheets[i]!])) as Record<PowerUp, Sheet>;
  return {
    font: new PixelFont(white, black, m.font),
    background,
    characters,
    appearing,
    disappearing,
    boxIdle,
    boxHit,
    boxBreak,
    collected,
    powerUps,
    saw,
    trampolineIdle,
    trampolineJump,
    fallingOn,
    fallingOff,
    confetti,
    fps: m.fps,
  };
}

const STEP_MS = 1000 / UPDATES_PER_SECOND;

async function main(): Promise<void> {
  conn.start();
  manifest = await loadManifest();
  audio.music('title'); // only heard where the browser allows sound before the OK press (9.3)
  void audio.load();
  void loadStreaks().then((config) => (streakConfig = config));
  void loadLevels()
    .then((all) => {
      state.levelNames = all.map((l) => l.data.name);
      sendStates();
    })
    .catch(showError);
  const sprites = await loadSprites(manifest);
  const lobbyGfx = { font: sprites.font, background: sprites.background, characters: sprites.characters, fps: sprites.fps };
  const start = performance.now();
  let last = start;
  let pending = 0; // time not yet simulated

  const frame = (now: number) => {
    const time = (now - start) / 1000;
    // Fixed 60 updates per second, whatever the display's refresh rate (DESIGN.md 4).
    // After a long stall (tab hidden), skip ahead instead of running hundreds of updates.
    pending += Math.min(now - last, 250);
    last = now;
    if (match) {
      checkHumans(match, now);
      if (match?.over && now >= match.over.until) setScreen('lobby');
      else if (match && !match.over && game?.resultsUntil && now >= game.resultsUntil && !loadingGame) afterRound(match);
    }
    if (game && match) {
      const g = game;
      const m = match;
      const playing = !g.resultsUntil && !g.paused && !m.over;
      while (pending >= STEP_MS) {
        if (playing) updateGame(g);
        else if (m.over) effects.updateConfetti();
        pending -= STEP_MS;
      }
      drawArena(ctx, g.arena, sprites, g.world, effects, playing ? pending / STEP_MS : 1, time);
      drawHud(ctx, sprites, g.world, names(), m.wins);
      announcer.update(now / 1000);
      if (m.over) {
        const wins = m.wins.map((w, slot) => (m.played[slot] ? w : null));
        drawMatchResults(ctx, sprites, sprites.confetti, effects.confetti, names(), { winner: m.over.winner, wins, kills: m.kills, deaths: m.deaths }, time);
      } else if (g.resultsUntil) {
        drawResults(ctx, sprites, g.world, names(), m.wins, state.settings.roundsToWin);
      } else {
        if (g.paused) drawPaused(ctx, sprites);
        else announcer.draw(ctx, sprites.font, now / 1000);
      }
    } else {
      pending = 0;
      state.slots.forEach((slot, i) => {
        slot.buttons = inputs.heldFor(i);
        const left = (slot.buttons & Button.Left) !== 0;
        if (left !== ((slot.buttons & Button.Right) !== 0)) slot.facingLeft = left;
      });
      if (state.screen === 'start') drawStart(ctx, lobbyGfx, time);
      else {
        state.slots.forEach((slot, i) => (slot.keyboard = inputs.keyboardSlots.has(i)));
        drawLobby(ctx, lobbyGfx, { code: state.code, qr: state.qr, slots: state.slots, settings: state.settings, levelNames: state.levelNames }, time);
      }
    }
    drawScanlines(ctx, !game && state.screen === 'lobby' ? QR_AREA : undefined);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** assets/announcer/streaks.json, or the built-in thresholds if it is missing or broken (8.1). */
async function loadStreaks(): Promise<StreakConfig> {
  try {
    const res = await fetch(`${ASSETS}announcer/streaks.json`);
    if (!res.ok) return DEFAULT_STREAKS;
    const config = (await res.json()) as Partial<StreakConfig>;
    return { ...DEFAULT_STREAKS, ...config };
  } catch {
    return DEFAULT_STREAKS;
  }
}

function showError(err: unknown): void {
  statusEl.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`;
  statusEl.hidden = false;
}

main().catch(showError);
