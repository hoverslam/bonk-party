// TV page: creates the room, shows the start and lobby screens, and shows the
// phones' button presses.

import {
  BUTTON_MASK,
  Button,
  SLOT_COUNT,
  type CreatedMsg,
  type ErrorMsg,
  type InputMsg,
  type PingMsg,
  type PlayerMsg,
  type PongMsg,
  type StateMsg,
} from '../../shared/protocol.js';
import { Connection } from '../common/socket.js';
import { loadImage, loadManifest, loadSheet, spriteUrl } from './assets.js';
import { unlockAudio } from './audio.js';
import { PixelFont } from './font.js';
import { renderQr } from './qr.js';
import { drawLobby, drawStart, type Gfx, type SlotView } from './screens.js';
import { setupStage } from './stage.js';

type ServerMsg = CreatedMsg | PlayerMsg | InputMsg | PingMsg | ErrorMsg;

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
  screen: 'start' as 'start' | 'lobby',
  code: '',
  joinUrl: '',
  qr: null as HTMLCanvasElement | null,
  slots: Array.from({ length: SLOT_COUNT }, (): SlotView => ({ name: null, connected: false, host: false, buttons: 0, facingLeft: false })),
};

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
    for (const slot of state.slots) slot.buttons = 0;
  },
});

function handleMessage(msg: ServerMsg): void {
  switch (msg.t) {
    case 'created':
      onCreated(msg);
      break;
    case 'player': {
      const slot = state.slots[msg.slot];
      if (!slot) return;
      slot.name = msg.name;
      slot.connected = msg.connected;
      slot.host = msg.host;
      if (!msg.connected) slot.buttons = 0; // a disconnected player's character stands still
      if (msg.name !== null && msg.connected) {
        const st: StateMsg = { t: 'st', to: msg.slot, phase: 'lobby', lives: null, item: null, isHost: msg.host };
        conn.send(st);
      }
      break;
    }
    case 'in': {
      const slot = state.slots[msg.slot];
      if (!slot || slot.name === null || typeof msg.b !== 'number') return;
      slot.buttons = msg.b & BUTTON_MASK;
      const left = (slot.buttons & Button.Left) !== 0;
      const right = (slot.buttons & Button.Right) !== 0;
      if (left !== right) slot.facingLeft = left;
      break;
    }
    case 'ping': {
      const pong: PongMsg = { t: 'pong', to: msg.slot, ts: msg.ts };
      conn.send(pong);
      break;
    }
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

function updateOverlay(): void {
  const lobby = state.screen === 'lobby';
  joinUrlEl.hidden = !lobby || !state.joinUrl;
  hintEl.hidden = !lobby || !hintEl.textContent;
}

// --- Start screen: one OK press unlocks sound and goes fullscreen (9.3, 13.5) ---

function pressOk(): void {
  if (state.screen !== 'start') return;
  unlockAudio();
  document.documentElement.requestFullscreen?.().catch(() => {});
  state.screen = 'lobby';
  updateOverlay();
}

window.addEventListener('keydown', (e) => {
  // Fire TV remote OK arrives as Enter; some remotes send keyCode 23 (DPAD_CENTER).
  if (e.key === 'Enter' || e.key === ' ' || e.keyCode === 23) {
    e.preventDefault();
    pressOk();
  }
});
window.addEventListener('pointerdown', pressOk);

// --- Drawing ---------------------------------------------------------------------------

async function loadGfx(): Promise<Gfx> {
  const manifest = await loadManifest();
  const [white, black, background, characters] = await Promise.all([
    loadImage(spriteUrl(manifest, manifest.font.white)),
    loadImage(spriteUrl(manifest, manifest.font.black)),
    loadImage(spriteUrl(manifest, manifest.backgrounds.Green!)),
    Promise.all(
      manifest.characters.map(async (c) => {
        const a = manifest.characterAnimations;
        const [idle, run, jump] = await Promise.all([loadSheet(manifest, a.idle, c.folder), loadSheet(manifest, a.run, c.folder), loadSheet(manifest, a.jump, c.folder)]);
        return { idle, run, jump };
      }),
    ),
  ]);
  return { font: new PixelFont(white, black, manifest.font), background, characters, fps: manifest.fps };
}

async function main(): Promise<void> {
  conn.start();
  const gfx = await loadGfx();
  const start = performance.now();
  const frame = (now: number) => {
    const time = (now - start) / 1000;
    if (state.screen === 'start') drawStart(ctx, gfx, time);
    else drawLobby(ctx, gfx, { code: state.code, qr: state.qr, slots: state.slots }, time);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main().catch((err: unknown) => {
  statusEl.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`;
  statusEl.hidden = false;
});
