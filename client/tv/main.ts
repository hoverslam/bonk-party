// TV page: creates the room, shows the start and lobby screens, and runs the game.

import { Bots } from '../../shared/bots.js';
import { RULES, addPlayer, createWorld, stepWorld, type GameEvent, type World } from '../../shared/game.js';
import { DEFAULT_STREAKS, Streaks, type StreakConfig } from '../../shared/streaks.js';
import { POWER_UPS, type PowerUp } from '../../shared/items.js';
import { parseLevel, type LevelData } from '../../shared/level.js';
import { UPDATES_PER_SECOND, type Input } from '../../shared/physics.js';
import {
  BUTTON_MASK,
  Button,
  DEFAULT_SETTINGS,
  SLOT_COUNT,
  type BuzzMsg,
  type CreatedMsg,
  type ErrorMsg,
  type InputMsg,
  type PingMsg,
  type PlayerMsg,
  type PongMsg,
  type Settings,
  type SettingsMsg,
  type StateMsg,
} from '../../shared/protocol.js';
import { Connection } from '../common/socket.js';
import { drawArena, loadArena, type ArenaGfx, type CharacterSheets, type Sprites } from './arena.js';
import { loadImage, loadManifest, loadSheet, spriteUrl, type Manifest, type Sheet } from './assets.js';
import { Announcer } from './announcer.js';
import { Audio } from './audio.js';
import { Effects } from './effects.js';
import { PixelFont } from './font.js';
import { drawHud, drawResults } from './hud.js';
import { Inputs } from './input.js';
import { renderQr } from './qr.js';
import { drawLobby, drawStart, type SlotView } from './screens.js';
import { setupStage } from './stage.js';

type ServerMsg = CreatedMsg | PlayerMsg | InputMsg | PingMsg | ErrorMsg | SettingsMsg | { t: 'start'; slot: number };

const canvas = document.getElementById('screen') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
ctx.imageSmoothingEnabled = false;
const overlay = document.getElementById('overlay')!;
const joinUrlEl = document.getElementById('join-url')!;
const hintEl = document.getElementById('hint')!;
const statusEl = document.getElementById('status')!;
setupStage(document.getElementById('stage')!, overlay);

// The room survives a page reload: the server keeps it for 60 s (12.3).
const ROOM_KEY = 'stomp-war:tv-room';
const RESULTS_MS = 5000; // 3.1
const BUZZ_DEATH = 250;
const BUZZ_KILL = 60;

const state = {
  screen: 'start' as 'start' | 'lobby' | 'game',
  code: '',
  joinUrl: '',
  qr: null as HTMLCanvasElement | null,
  slots: Array.from({ length: SLOT_COUNT }, (): SlotView => ({ name: null, keyboard: false, connected: false, host: false, buttons: 0, facingLeft: false })),
  settings: { ...DEFAULT_SETTINGS } as Settings,
};

/** The round being played. Until levels and rounds-to-win come, every round is in Meadow. */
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
}

let game: Game | null = null;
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
(window as unknown as { stompWar: object }).stompWar = {
  get game() {
    return game;
  },
  get screen() {
    return state.screen;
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
      if (state.screen === 'lobby') void startGame();
      break;
    case 'settings':
      onSettings(msg);
      break;
    case 'error':
      // 'replaced': this room was opened in another tab. Stop, so the two don't keep taking it from each other.
      conn.stop();
      statusEl.textContent = msg.code === 'replaced' ? 'This game was opened on another screen.' : `Server error: ${msg.code}`;
      statusEl.hidden = false;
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
  state.joinUrl = `${base}/c/${msg.code}`;
  state.qr = renderQr(state.joinUrl);
  joinUrlEl.textContent = state.joinUrl.replace(/^https?:\/\//, '');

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
  if (msg.cpuPlayers === 'fill' || msg.cpuPlayers === 'off') state.settings.cpuPlayers = msg.cpuPlayers;
  audio.play('settingChanged');
  sendStates();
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
  }
  const p = game?.world.players[slot];
  if (game && p && phoneControls(slot)) {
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
  joinUrlEl.hidden = !lobby || !state.joinUrl;
  hintEl.hidden = !lobby || !hintEl.textContent;
}

// --- Screens -----------------------------------------------------------------------------

/** Start screen: one OK press unlocks sound and goes fullscreen (9.3, 13.5). */
function pressOk(): void {
  if (state.screen !== 'start') return;
  audio.unlock();
  document.documentElement.requestFullscreen?.().catch(() => {});
  setScreen('lobby');
}

let loadingGame = false;

async function startGame(): Promise<void> {
  if (!manifest || loadingGame || !canStart()) return;
  loadingGame = true;
  try {
    const res = await fetch('/assets/levels/level1.json');
    if (!res.ok) throw new Error(`Could not load the level (${res.status})`);
    const level = parseLevel((await res.json()) as LevelData);
    const arena = await loadArena(manifest, level);
    if (state.screen !== 'lobby') return;
    const world = createWorld(level, { countdown: RULES.countdownTicks });
    const humans = humanSlots();
    const owners: (string | null)[] = [];
    const cpu: boolean[] = [];
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      owners.push(state.slots[slot]!.name);
      cpu.push(!humans.includes(slot) && state.settings.cpuPlayers === 'fill');
      if (humans.includes(slot) || cpu[slot]) addPlayer(world, slot);
      inputs.take(slot); // forget Jump presses made in the lobby
    }
    // Difficulty becomes a host setting with the other settings (M7); until then Normal.
    const cpuSlots = cpu.flatMap((isCpu, slot) => (isCpu ? [slot] : []));
    const bots = cpuSlots.length > 0 ? new Bots(level, cpuSlots, 'normal') : null;
    effects.reset();
    announcer.reset();
    game = { world, arena, owners, abandoned: owners.map(() => false), cpu, bots, resultsUntil: 0, streaks: new Streaks(streakConfig) };
    setScreen('game');
    audio.music(level.data.music); // the level's track starts with the countdown (9.2)
  } catch (err) {
    showError(err);
  } finally {
    loadingGame = false;
  }
}

function setScreen(screen: typeof state.screen): void {
  state.screen = screen;
  if (screen !== 'game') {
    game = null;
    announcer.reset();
  }
  if (screen === 'lobby') audio.music('lobby');
  updateOverlay();
  sendStates();
}

window.addEventListener('keydown', (e) => {
  // Fire TV remote OK arrives as Enter; some remotes send keyCode 23 (DPAD_CENTER).
  const ok = e.key === 'Enter' || e.keyCode === 23;
  if (state.screen === 'start' && (ok || e.key === ' ')) {
    e.preventDefault();
    pressOk();
  } else if (state.screen === 'lobby' && ok) {
    // Keyboard testing (10.3): Enter starts, Escape goes back to the lobby.
    void startGame();
  } else if (state.screen === 'game' && e.key === 'Escape') {
    setScreen('lobby');
  }
});
window.addEventListener('pointerdown', pressOk);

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
      audio.play(e.final ? 'outOfLives' : 'death');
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

async function loadSprites(m: Manifest): Promise<Sprites & { background: HTMLImageElement; fps: number }> {
  const sheet = (name: string) => loadSheet(m, m.sprites[name]!);
  const kinds = Object.keys(POWER_UP_SPRITES) as PowerUp[];
  const [white, black, background, characters, appearing, disappearing, boxIdle, boxHit, boxBreak, collected, powerUpSheets] = await Promise.all([
    loadImage(spriteUrl(m, m.font.white)),
    loadImage(spriteUrl(m, m.font.black)),
    loadImage(spriteUrl(m, m.backgrounds.Green!)),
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
  ]);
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
    if (game?.resultsUntil && now >= game.resultsUntil) setScreen('lobby'); // until match flow: back to the lobby
    if (game) {
      const g = game;
      if (!g.resultsUntil) {
        while (pending >= STEP_MS) {
          updateGame(g);
          pending -= STEP_MS;
        }
      }
      drawArena(ctx, g.arena, sprites, g.world, effects, g.resultsUntil ? 1 : pending / STEP_MS, time);
      drawHud(ctx, sprites, g.world, names());
      announcer.update(now / 1000);
      if (!g.resultsUntil) announcer.draw(ctx, sprites.font, now / 1000);
      if (g.resultsUntil) drawResults(ctx, sprites, g.world, names());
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
        drawLobby(ctx, lobbyGfx, { code: state.code, qr: state.qr, slots: state.slots, settings: state.settings }, time);
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** assets/announcer/streaks.json, or the built-in thresholds if it is missing or broken (8.1). */
async function loadStreaks(): Promise<StreakConfig> {
  try {
    const res = await fetch('/assets/announcer/streaks.json');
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
