// TV start and lobby screens (DESIGN.md 11.3), drawn on the 960x540 canvas.
// Everything important stays inside the 5% overscan margin (48 x 27 px).

import { Button, type Settings } from '../../shared/protocol.js';
import { SLOT_COLORS } from '../common/slots.js';
import type { Sheet } from './assets.js';
import type { PixelFont } from './font.js';
import { HEIGHT, WIDTH } from './stage.js';
import { THEME, darkBackground, drawPanel, rgba, withGlow } from './theme.js';

export interface Gfx {
  font: PixelFont;
  background: HTMLImageElement;
  /** Per slot: the character's animations. */
  characters: { idle: Sheet; run: Sheet; jump: Sheet }[];
  fps: number;
}

export interface SlotView {
  /** null: no phone has joined this slot. */
  name: string | null;
  /** A keyboard player uses this slot (10.3). */
  keyboard: boolean;
  connected: boolean;
  host: boolean;
  buttons: number;
  facingLeft: boolean;
}

export interface LobbyView {
  code: string;
  qr: HTMLCanvasElement | null;
  slots: SlotView[];
  settings: Settings;
  /** Level names, level 1 first. */
  levelNames: string[];
}

/** Tiled background, scrolling slowly diagonally. */
export function drawBackground(ctx: CanvasRenderingContext2D, img: HTMLImageElement | HTMLCanvasElement, time: number): void {
  const size = img.width;
  const offset = Math.floor((time * 16) % size);
  for (let y = -size; y < HEIGHT + size; y += size) {
    for (let x = -size; x < WIDTH + size; x += size) ctx.drawImage(img, x + offset, y + offset);
  }
}

export function drawStart(ctx: CanvasRenderingContext2D, gfx: Gfx, time: number): void {
  drawBackground(ctx, darkBackground(gfx.background), time);
  gfx.font.draw(ctx, 'BONK PARTY', WIDTH / 2, 140, { scale: 8, align: 'center', split: true, glow: THEME.accent });
  // Four characters running in place under the title.
  gfx.characters.forEach((c, i) => c.run.draw(ctx, time * gfx.fps + i * 3, WIDTH / 2 - 200 + i * 100, 250, 3, i >= 2));
  if (Math.floor(time * 2) % 2 === 0) {
    gfx.font.draw(ctx, 'PRESS OK TO START', WIDTH / 2, 400, { scale: 3, align: 'center', color: THEME.accent, glow: THEME.accent });
  }
}

// Layout of the lobby screen.
const QR_BOX = { x: 60, y: 100, size: 256 };
/** The QR code's white card: no scanlines over it, so phones read it easily. */
export const QR_AREA = { x: QR_BOX.x, y: QR_BOX.y, w: QR_BOX.size, h: QR_BOX.size };
const CARD = { w: 262, h: 150, x: [360, 638], y: [92, 250] };
const SETTINGS_BOX = { y: 410, rowH: 18 };

export function drawLobby(ctx: CanvasRenderingContext2D, gfx: Gfx, view: LobbyView, time: number): void {
  const { font } = gfx;
  drawBackground(ctx, darkBackground(gfx.background), time);
  font.draw(ctx, 'BONK PARTY', WIDTH / 2, 36, { scale: 4, align: 'center', split: true, glow: THEME.accent });

  // QR code on a white card in two silver rings, at the largest whole number of pixels per module.
  const ring = (inset: number, color: string) =>
    withGlow(ctx, rgba(color, 0.7), 12, () => {
      ctx.fillStyle = color;
      ctx.fillRect(QR_BOX.x - inset, QR_BOX.y - inset, QR_BOX.size + inset * 2, QR_BOX.size + inset * 2);
    });
  ring(8, THEME.lineDim);
  ctx.fillStyle = THEME.void;
  ctx.fillRect(QR_BOX.x - 6, QR_BOX.y - 6, QR_BOX.size + 12, QR_BOX.size + 12);
  ring(2, THEME.accent);
  ctx.fillStyle = '#fff';
  ctx.fillRect(QR_BOX.x, QR_BOX.y, QR_BOX.size, QR_BOX.size);
  if (view.qr) {
    const scale = Math.floor(QR_BOX.size / view.qr.width);
    const size = view.qr.width * scale;
    const offset = Math.floor((QR_BOX.size - size) / 2);
    ctx.drawImage(view.qr, QR_BOX.x + offset, QR_BOX.y + offset, size, size);
  }
  // The join URL goes under the QR code as HTML (#join-url), the pixel font has no '/'.
  const cx = QR_BOX.x + QR_BOX.size / 2;
  font.draw(ctx, 'ROOM CODE', cx, 396, { scale: 2, align: 'center', color: THEME.accent });
  font.draw(ctx, view.code || '----', cx, 424, { scale: 5, align: 'center', split: true });

  view.slots.forEach((slot, i) => drawSlot(ctx, gfx, slot, view.settings, i, CARD.x[i % 2]!, CARD.y[i >> 1]!, time));

  // The host's current settings (11.3), in two columns under the player cards.
  const s = view.settings;
  const level = s.level === 'random' ? 'RANDOM' : `${s.level} ${view.levelNames[Number(s.level) - 1] ?? ''}`;
  const columns = [
    [`LEVEL: ${level}`, `LIVES: ${s.lives}`, `ROUNDS TO WIN: ${s.roundsToWin}`, `CPU PLAYERS: ${s.cpuPlayers}`, `CPU DIFFICULTY: ${s.difficulty}`],
    [`POWER-UPS: ${s.powerUps}`, `ANNOUNCER: ${s.announcer}`, `MUSIC: ${s.music}`, `SCREEN CRUNCH: ${s.crunch}`],
  ];
  const right = CARD.x[1]! + CARD.w;
  ctx.fillStyle = THEME.panel;
  ctx.fillRect(CARD.x[0]!, SETTINGS_BOX.y, right - CARD.x[0]!, columns[0]!.length * SETTINGS_BOX.rowH + 10);
  ctx.strokeStyle = THEME.line;
  ctx.lineWidth = 1;
  ctx.strokeRect(CARD.x[0]! + 0.5, SETTINGS_BOX.y + 0.5, right - CARD.x[0]! - 1, columns[0]!.length * SETTINGS_BOX.rowH + 9);
  columns.forEach((lines, c) => {
    const maxChars = Math.floor((CARD.w - 12) / font.w);
    lines.forEach((line, r) => {
      // The name of the setting dim, its value bright.
      const text = fit(line, maxChars);
      const at = text.indexOf(': ');
      const cut = at < 0 ? 0 : at + 2;
      const x = CARD.x[c]! + 8;
      const y = SETTINGS_BOX.y + 8 + r * SETTINGS_BOX.rowH;
      font.draw(ctx, text.slice(0, cut), x, y, { color: THEME.muted });
      font.draw(ctx, text.slice(cut), x + font.width(text.slice(0, cut)), y, { color: THEME.text });
    });
  });
}

/** Capitals and the font's characters only, cut to length. */
function fit(text: string, max: number): string {
  const clean = text.toUpperCase().replace(/[^A-Z0-9.,:?!()+\- ]/g, ' ');
  return clean.length > max ? `${clean.slice(0, max - 2)}..` : clean;
}

function drawSlot(ctx: CanvasRenderingContext2D, gfx: Gfx, slot: SlotView, settings: Settings, i: number, x: number, y: number, time: number): void {
  const { font } = gfx;
  const color = SLOT_COLORS[i]!;
  const joined = slot.name !== null || slot.keyboard;
  const connected = slot.connected || (slot.name === null && slot.keyboard);

  // A joined player's card glows in their color; an open slot is dim and dashed (11.6).
  drawPanel(ctx, x, y, CARD.w, CARD.h, joined && connected ? color : null);
  font.draw(ctx, `P${i + 1}`, x + 8, y + 8, { scale: 2, color });
  if (slot.host) font.draw(ctx, 'HOST', x + CARD.w - 8, y + 8, { scale: 2, align: 'right', color });

  // An empty slot is played by a bot if CPU players are on (6).
  const label = slot.name ?? (slot.keyboard ? 'KEYBOARD' : settings.cpuPlayers === 'fill' ? 'CPU' : 'OPEN');
  font.draw(ctx, label, x + CARD.w / 2, y + 32, { scale: 2, align: 'center', color: joined ? THEME.text : THEME.muted });

  // The character reacts to the phone's buttons: run while left or right is held, jump pose while jump is held.
  const anim = gfx.characters[i]!;
  const left = (slot.buttons & Button.Left) !== 0;
  const right = (slot.buttons & Button.Right) !== 0;
  const sheet = slot.buttons & Button.Jump ? anim.jump : left !== right ? anim.run : anim.idle;
  const frame = joined ? time * gfx.fps : 0;
  ctx.globalAlpha = joined && connected ? 1 : 0.35;
  sheet.draw(ctx, frame, x + CARD.w / 2 - 32, y + 54, 2, slot.facingLeft);
  ctx.globalAlpha = 1;

  const bottom = y + CARD.h - 22;
  if (!joined) {
    font.draw(ctx, 'SCAN TO JOIN', x + CARD.w / 2, bottom + 4, { align: 'center', color: THEME.muted });
  } else if (!connected) {
    font.draw(ctx, 'RECONNECTING', x + CARD.w / 2, bottom + 4, { align: 'center', color: THEME.muted });
  } else {
    drawButtons(ctx, font, slot.buttons, color, x + CARD.w / 2, bottom);
  }
}

/** A row of five keys that light up while the phone holds them. */
function drawButtons(ctx: CanvasRenderingContext2D, font: PixelFont, buttons: number, color: string, cx: number, y: number): void {
  const keys = [Button.Left, Button.Right, Button.Down, Button.Jump, Button.Action];
  const w = 26;
  const h = 18;
  const gap = 6;
  let x = Math.round(cx - (keys.length * w + (keys.length - 1) * gap) / 2);
  for (const key of keys) {
    const down = (buttons & key) !== 0;
    ctx.fillStyle = down ? color : THEME.line;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = down ? THEME.void : THEME.text;
    const mx = x + w / 2;
    const my = y + h / 2;
    if (key === Button.Left) triangle(ctx, mx + 4, my - 5, mx + 4, my + 5, mx - 4, my);
    else if (key === Button.Right) triangle(ctx, mx - 4, my - 5, mx - 4, my + 5, mx + 4, my);
    else if (key === Button.Down) triangle(ctx, mx - 5, my - 4, mx + 5, my - 4, mx, my + 4);
    else font.draw(ctx, key === Button.Jump ? 'A' : 'B', mx, y + 4, { align: 'center', color: down ? THEME.void : THEME.text });
    x += w + gap;
  }
}

function triangle(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineTo(x3, y3);
  ctx.closePath();
  ctx.fill();
}
