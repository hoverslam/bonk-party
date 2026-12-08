// The Void Arena look (DESIGN.md 11.6): a near-black arena in neutral graphite and silver,
// soft glows and faint CRT scanlines. The only colors are the players' slot colors (common/slots.ts),
// so a color on screen always means a player. Colors and the small drawing helpers that make the look.

import { HEIGHT, WIDTH } from './stage.js';

export const THEME = {
  /** Behind everything. */
  void: '#07070a',
  /** Panels and cards. */
  panel: '#111116',
  /** Empty or knocked-out panels. */
  panelDim: '#0b0b0f',
  /** Thin lines and switched-off keys. */
  line: '#2c2d36',
  /** The dashed border of empty slots and lost lives. */
  lineDim: '#4a4c58',
  /** Silver: the arena frame, headings, glows. */
  accent: '#d9dde8',
  /** The two offset copies behind split text: dark left, light right. */
  splitDark: '#4d505e',
  splitLight: '#a9adbb',
  text: '#f4f5f8',
  muted: '#8e909b',
} as const;

/** How dark the background tiles of the menus (and of levels without a theme) are: the void color at this opacity. */
const BACKGROUND_DIM = 0.78;
/** How dark a theme's background picture is. Lighter than the tiles, so the scene shows. */
const SCENE_DIM = 0.45;

const darkened = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

/** A darkened copy of a background tile, made once per image. */
export function darkBackground(img: HTMLImageElement): HTMLCanvasElement {
  let canvas = darkened.get(img);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    ctx.fillStyle = rgba(THEME.void, BACKGROUND_DIM);
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    darkened.set(img, canvas);
  }
  return canvas;
}

/**
 * A theme's background picture filling a w x h area, darkened. It is scaled up by the smallest whole
 * number that covers the area, with sharp pixels, and centered: what sticks out is cut off.
 */
export function darkScene(img: HTMLImageElement, w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const scale = Math.max(Math.ceil(w / img.width), Math.ceil(h / img.height));
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh);
  ctx.fillStyle = rgba(THEME.void, SCENE_DIM);
  ctx.fillRect(0, 0, w, h);
  return canvas;
}

/** '#rrggbb' moved toward another '#rrggbb' by t (0: unchanged, 1: the other color). */
export function mix(hex: string, other: string, t: number): string {
  const a = Number.parseInt(hex.slice(1), 16);
  const b = Number.parseInt(other.slice(1), 16);
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return `#${((channel(16) << 16) | (channel(8) << 8) | channel(0)).toString(16).padStart(6, '0')}`;
}

/**
 * How a line that belongs to a player is drawn (11.6): all in their slot color, with a glow of it
 * and split edges in a darker and a lighter shade of it. Without a player: white, neutral split, silver glow.
 */
export function lineStyle(color: string | null): { color?: string; glow: string; split: true | [string, string] } {
  if (!color) return { glow: THEME.accent, split: true };
  return { color, glow: color, split: [mix(color, '#000000', 0.55), mix(color, '#ffffff', 0.55)] };
}

/** '#rrggbb' at an opacity. */
export function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Runs draw with a soft glow of the color around everything it draws. */
export function withGlow(ctx: CanvasRenderingContext2D, color: string, blur: number, draw: () => void): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  draw();
  ctx.restore();
}

/**
 * A panel: dark fill and a 2 px border. With a color the border glows in it;
 * without, the border is a dim dashed line (an empty slot, a knocked-out player).
 */
export function drawPanel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, border: string | null): void {
  ctx.fillStyle = border ? THEME.panel : THEME.panelDim;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  ctx.lineWidth = 2;
  if (border) {
    ctx.strokeStyle = border;
    ctx.shadowColor = rgba(border, 0.6);
    ctx.shadowBlur = 10;
  } else {
    ctx.strokeStyle = THEME.lineDim;
    ctx.setLineDash([6, 4]);
  }
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  ctx.restore();
}

/** A 7 x 7 pixel diamond centered on cx, cy: filled, or just its outline. */
export function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string, filled: boolean): void {
  ctx.fillStyle = color;
  for (let row = -3; row <= 3; row++) {
    const half = 3 - Math.abs(row);
    if (filled) ctx.fillRect(cx - half, cy + row, half * 2 + 1, 1);
    else {
      ctx.fillRect(cx - half, cy + row, 1, 1);
      if (half > 0) ctx.fillRect(cx + half, cy + row, 1, 1);
    }
  }
}

let scanlines: CanvasPattern | null = null;

/** Faint CRT scanlines over the whole screen: one dark line in every three. Never over `skip` (the QR code). */
export function drawScanlines(ctx: CanvasRenderingContext2D, skip?: { x: number; y: number; w: number; h: number }): void {
  if (!scanlines) {
    const tile = document.createElement('canvas');
    tile.width = 1;
    tile.height = 3;
    const t = tile.getContext('2d')!;
    t.fillStyle = 'rgba(0, 0, 0, 0.22)';
    t.fillRect(0, 0, 1, 1);
    scanlines = ctx.createPattern(tile, 'repeat');
  }
  if (!scanlines) return;
  ctx.save();
  if (skip) {
    ctx.beginPath();
    ctx.rect(0, 0, WIDTH, HEIGHT);
    ctx.rect(skip.x, skip.y, skip.w, skip.h);
    ctx.clip('evenodd');
  }
  ctx.fillStyle = scanlines;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.restore();
}
