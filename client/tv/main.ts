// TV page: creates the room, shows the start and lobby screens, and runs the game.

import { addPlayer, createWorld, removePlayer, stepWorld, type World } from '../../shared/game.js';
import { parseLevel, type LevelData } from '../../shared/level.js';
import { UPDATES_PER_SECOND } from '../../shared/physics.js';
import {
  BUTTON_MASK,
  Button,
  SLOT_COUNT,
  type CreatedMsg,
  type ErrorMsg,
  type InputMsg,
  type Phase,
  type PingMsg,
  type PlayerMsg,
  type PongMsg,
  type StateMsg,
} from '../../shared/protocol.js';
import { Connection } from '../common/socket.js';
import { drawArena, loadArena, type ArenaGfx, type CharacterSheets } from './arena.js';
import { loadImage, loadManifest, loadSheet, spriteUrl, type Manifest } from './assets.js';
import { unlockAudio } from './audio.js';
import { PixelFont } from './font.js';
import { Inputs } from './input.js';
import { renderQr } from './qr.js';
import { drawLobby, drawStart, type Gfx, type SlotView } from './screens.js';
import { setupStage } from './stage.js';

type ServerMsg = CreatedMsg | PlayerMsg | InputMsg | PingMsg | ErrorMsg | { t: 'start'; slot: number };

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

const state = {
  screen: 'start' as 'start' | 'lobby' | 'game',
  code: '',
  joinUrl: '',
  qr: null as HTMLCanvasElement | null,
  slots: Array.from({ length: SLOT_COUNT }, (): SlotView => ({ name: null, connected: false, host: false, buttons: 0, facingLeft: false })),
};

/** The round being played. Until rounds and levels come in, every game is Meadow. */
let game: { world: World; arena: ArenaGfx } | null = null;
let manifest: Manifest | null = null;
const inputs = new Inputs();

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
      if (state.slots[msg.slot]?.name != null && typeof msg.b === 'number') inputs.setPhone(msg.slot, msg.b & BUTTON_MASK);
      break;
    case 'ping': {
      const pong: PongMsg = { t: 'pong', to: msg.slot, ts: msg.ts };
      conn.send(pong);
      break;
    }
    case 'start':
      if (state.screen === 'lobby') void startGame();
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
  const joined = slot.name === null && msg.name !== null;
  slot.name = msg.name;
  slot.connected = msg.connected;
  slot.host = msg.host;
  if (!msg.connected) inputs.setPhone(msg.slot, 0); // a disconnected player's character stands still (12.3)

  if (game) {
    // Until rounds exist (DESIGN.md 3.1), phones that join during a game come straight in, and players whose
    // slot was given up leave, unless the keyboard plays that slot.
    if (joined && !game.world.players[msg.slot]) addPlayer(game.world, msg.slot);
    if (msg.name === null && !inputs.keyboardSlots.has(msg.slot)) removePlayer(game.world, msg.slot);
  }
  if (msg.name !== null && msg.connected) sendState(msg.slot);
}

function phase(): Phase {
  return state.screen === 'game' ? 'play' : 'lobby';
}

function sendState(slot: number): void {
  const info = state.slots[slot];
  if (!info || info.name === null) return;
  const st: StateMsg = { t: 'st', to: slot, phase: phase(), lives: null, item: null, isHost: info.host };
  conn.send(st);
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
  unlockAudio();
  document.documentElement.requestFullscreen?.().catch(() => {});
  setScreen('lobby');
}

let loadingGame = false;

async function startGame(): Promise<void> {
  if (!manifest || loadingGame) return;
  loadingGame = true;
  try {
    const res = await fetch('/assets/levels/level1.json');
    if (!res.ok) throw new Error(`Could not load the level (${res.status})`);
    const level = parseLevel((await res.json()) as LevelData);
    const arena = await loadArena(manifest, level);
    if (state.screen !== 'lobby') return;
    const world = createWorld(level);
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      if (state.slots[slot]!.name !== null || inputs.keyboardSlots.has(slot)) addPlayer(world, slot);
      inputs.take(slot); // forget Jump presses made in the lobby
    }
    game = { world, arena };
    setScreen('game');
  } catch (err) {
    showError(err);
  } finally {
    loadingGame = false;
  }
}

function setScreen(screen: typeof state.screen): void {
  state.screen = screen;
  if (screen !== 'game') game = null;
  updateOverlay();
  for (let slot = 0; slot < SLOT_COUNT; slot++) sendState(slot);
}

inputs.onKeyboardPlayer = (slot) => {
  if (game && !game.world.players[slot]) addPlayer(game.world, slot);
};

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

// --- Main loop -----------------------------------------------------------------------------

async function loadGfx(m: Manifest): Promise<Gfx & { sheets: CharacterSheets[] }> {
  const [white, black, background, sheets] = await Promise.all([
    loadImage(spriteUrl(m, m.font.white)),
    loadImage(spriteUrl(m, m.font.black)),
    loadImage(spriteUrl(m, m.backgrounds.Green!)),
    Promise.all(
      m.characters.map(async (c): Promise<CharacterSheets> => {
        const a = m.characterAnimations;
        const [idle, run, jump, fall] = await Promise.all([a.idle, a.run, a.jump, a.fall].map((def) => loadSheet(m, def, c.folder)));
        return { idle: idle!, run: run!, jump: jump!, fall: fall! };
      }),
    ),
  ]);
  return { font: new PixelFont(white, black, m.font), background, characters: sheets, sheets, fps: m.fps };
}

const STEP_MS = 1000 / UPDATES_PER_SECOND;

async function main(): Promise<void> {
  conn.start();
  manifest = await loadManifest();
  const gfx = await loadGfx(manifest);
  const start = performance.now();
  let last = start;
  let pending = 0; // time not yet simulated

  const frame = (now: number) => {
    const time = (now - start) / 1000;
    // Fixed 60 updates per second, whatever the display's refresh rate (DESIGN.md 4).
    // After a long stall (tab hidden), skip ahead instead of running hundreds of updates.
    pending += Math.min(now - last, 250);
    last = now;
    if (game) {
      while (pending >= STEP_MS) {
        stepWorld(
          game.world,
          state.slots.map((_, slot) => inputs.take(slot)),
        );
        pending -= STEP_MS;
      }
      drawArena(ctx, game.arena, gfx.sheets, game.world, pending / STEP_MS, time);
    } else {
      pending = 0;
      state.slots.forEach((slot, i) => {
        slot.buttons = inputs.heldFor(i);
        const left = (slot.buttons & Button.Left) !== 0;
        if (left !== ((slot.buttons & Button.Right) !== 0)) slot.facingLeft = left;
      });
      if (state.screen === 'start') drawStart(ctx, gfx, time);
      else drawLobby(ctx, gfx, { code: state.code, qr: state.qr, slots: state.slots }, time);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function showError(err: unknown): void {
  statusEl.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`;
  statusEl.hidden = false;
}

main().catch(showError);
