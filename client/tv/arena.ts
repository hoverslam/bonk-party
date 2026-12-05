// Draws the arena: level background, terrain, platforms, item boxes, players and effects
// (DESIGN.md 3.6, 7.1, 11.1, 11.2).

import { RULES, playersOf, type Player, type World } from '../../shared/game.js';
import { ARENA_H, ARENA_W, COLS, ROWS, TILE, Tile, tileAt, type Level } from '../../shared/level.js';
import { PHYSICS, UPDATES_PER_SECOND, type Pose } from '../../shared/physics.js';
import { SLOT_COLORS } from '../common/slots.js';
import { loadImage, spriteUrl, type Manifest, type Sheet } from './assets.js';
import { POPUP_LIFETIME, type Effects } from './effects.js';
import type { PixelFont } from './font.js';
import { drawBackground } from './screens.js';

/** Where the 640 x 480 arena sits on the 960 x 540 canvas. */
export const ARENA_X = 160;
export const ARENA_Y = 30;

export type CharacterSheets = Record<Pose | 'hit', Sheet>;

export interface Sprites {
  font: PixelFont;
  characters: CharacterSheets[];
  appearing: Sheet;
  disappearing: Sheet;
}

export interface ArenaGfx {
  level: Level;
  background: HTMLImageElement;
  /** Terrain and platforms, drawn once when the level loads. */
  tiles: HTMLCanvasElement;
  box: HTMLImageElement;
  boxes: { col: number; row: number }[];
}

export async function loadArena(manifest: Manifest, level: Level): Promise<ArenaGfx> {
  const bgFile = manifest.backgrounds[level.data.background] ?? manifest.backgrounds.Blue!;
  const [background, terrain, box] = await Promise.all([
    loadImage(spriteUrl(manifest, bgFile)),
    loadImage(spriteUrl(manifest, manifest.terrain.file)),
    loadImage(spriteUrl(manifest, manifest.sprites.boxIdle!.file)),
  ]);
  const boxes: ArenaGfx['boxes'] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) if (tileAt(level, col, row) === Tile.Box) boxes.push({ col, row });
  }
  return { level, background, tiles: renderTiles(manifest, level, terrain), box, boxes };
}

/**
 * Ground tiles are drawn as 2 x 2 pieces of 16 px from the style's 3 x 3 block, picked from the
 * neighbours: an edge where the neighbour is not ground. One-way platforms are a 16 x 5 strip with ends.
 */
function renderTiles(manifest: Manifest, level: Level, terrain: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ARENA_W;
  canvas.height = ARENA_H;
  const ctx = canvas.getContext('2d')!;
  const cell = manifest.terrain.cell;
  const style = manifest.terrain.styles[level.data.terrain] ?? manifest.terrain.styles.grass!;
  const strip = manifest.terrain.platformStyles[level.data.platforms] ?? manifest.terrain.platformStyles.wood!;
  const ground = (c: number, r: number) => tileAt(level, c, r) === Tile.Solid;
  const platform = (c: number, r: number) => tileAt(level, c, r) === Tile.OneWay;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = tileAt(level, c, r);
      const x = c * TILE;
      const y = r * TILE;
      if (tile === Tile.Solid) {
        for (const qy of [0, 1]) {
          for (const qx of [0, 1]) {
            const px = qx === 0 ? (ground(c - 1, r) ? 1 : 0) : ground(c + 1, r) ? 1 : 2;
            const py = qy === 0 ? (ground(c, r - 1) ? 1 : 0) : ground(c, r + 1) ? 1 : 2;
            ctx.drawImage(terrain, (style.col + px) * cell, (style.row + py) * cell, cell, cell, x + qx * cell, y + qy * cell, cell, cell);
          }
        }
      } else if (tile === Tile.OneWay) {
        const h = manifest.terrain.platformHeight;
        const left = platform(c - 1, r) ? 1 : 0;
        const right = platform(c + 1, r) ? 1 : 2;
        ctx.drawImage(terrain, (strip.col + left) * cell, strip.row * cell, cell, h, x, y, cell, h);
        ctx.drawImage(terrain, (strip.col + right) * cell, strip.row * cell, cell, h, x + cell, y, cell, h);
      }
    }
  }
  return canvas;
}

/**
 * Draws one frame. alpha (0..1) is how far the display is between the last two updates,
 * so movement stays smooth on screens that don't refresh at exactly 60 Hz.
 */
export function drawArena(ctx: CanvasRenderingContext2D, gfx: ArenaGfx, sprites: Sprites, world: World, fx: Effects, alpha: number, time: number): void {
  drawBackground(ctx, gfx.background, time);
  // Side panels for the HUD.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillRect(0, 0, ARENA_X, 540);
  ctx.fillRect(ARENA_X + ARENA_W, 0, 960 - ARENA_X - ARENA_W, 540);

  ctx.save();
  ctx.beginPath();
  ctx.rect(ARENA_X, ARENA_Y, ARENA_W, ARENA_H);
  ctx.clip();
  ctx.translate(ARENA_X, ARENA_Y);

  // Screen crunch (3.6): squash vertically around the middle and shake.
  const crunch = fx.crunchAmount();
  if (crunch > 0) {
    const shake = Math.round(3 * crunch);
    ctx.translate(randomInt(-shake, shake), ARENA_H / 2 + randomInt(-shake, shake));
    ctx.scale(1, 1 - 0.1 * crunch);
    ctx.translate(0, -ARENA_H / 2);
  }

  ctx.drawImage(gfx.tiles, 0, 0);
  for (const b of gfx.boxes) ctx.drawImage(gfx.box, b.col * TILE + (TILE - gfx.box.width) / 2, b.row * TILE + (TILE - gfx.box.height) / 2);

  // Ghosts behind everyone else.
  const players = playersOf(world).sort((a, b) => Number(b.state === 'ghost') - Number(a.state === 'ghost'));
  for (const p of players) drawPlayer(ctx, gfx.level, sprites, p, alpha, time);

  for (const popup of fx.popups) {
    const rise = Math.round((popup.age / POPUP_LIFETIME) * 20);
    sprites.font.draw(ctx, '+1', popup.x, popup.y - rise, { align: 'center', shadow: true });
  }
  ctx.restore();
}

const TICKS_PER_FRAME = UPDATES_PER_SECOND / 20; // animations play at 20 fps (11.1)

function drawPlayer(ctx: CanvasRenderingContext2D, level: Level, sprites: Sprites, p: Player, alpha: number, time: number): void {
  const sheets = sprites.characters[p.slot];
  if (!sheets) return;
  const b = p.body;
  const x = Math.round(lerpWrapped(b.prevX, b.x, alpha, ARENA_W));
  const y = Math.round(lerpWrapped(b.prevY, b.y, alpha, ARENA_H));
  // The 32 x 32 frame sits bottom-centered on the hitbox; the 96 x 96 effects are centered on the body.
  const sx = x - (32 - PHYSICS.width) / 2;
  const sy = y + PHYSICS.height - 32;
  const fxX = x + PHYSICS.width / 2 - 48;
  const fxY = y + PHYSICS.height / 2 - 48;
  const frameOf = (ticks: number) => Math.floor(ticks / TICKS_PER_FRAME);

  switch (p.state) {
    case 'appearing':
      wrapped(level, fxX, fxY, 96, (dx, dy) => sprites.appearing.draw(ctx, frameOf(p.stateTicks), dx, dy));
      break;
    case 'alive': {
      // Blink while invulnerable after spawning (3.4).
      if (p.invulnerable > 0 && Math.floor(p.invulnerable / 4) % 2 === 0) ctx.globalAlpha = 0.35;
      wrapped(level, sx, sy, 32, (dx, dy) => {
        sheets[b.pose].draw(ctx, frameOf(b.poseTicks), dx, dy, 1, b.facingLeft);
        drawSlotArrow(ctx, dx + 16, dy, SLOT_COLORS[p.slot]!);
      });
      ctx.globalAlpha = 1;
      break;
    }
    case 'dead':
      // The classic death: Hit animation, bounce up, fall off the bottom (3.6). Doesn't wrap vertically.
      if (p.corpse) {
        const cx = Math.round(p.corpse.x) - (32 - PHYSICS.width) / 2;
        const cy = Math.round(p.corpse.y) + PHYSICS.height - 32;
        wrapped({ ...level, wrapY: false }, cx, cy, 32, (dx, dy) => sheets.hit.draw(ctx, frameOf(p.stateTicks), dx, dy, 1, b.facingLeft));
      }
      break;
    case 'vanishing':
      if (p.stateTicks < RULES.outHitTicks) {
        wrapped(level, sx, sy, 32, (dx, dy) => sheets.hit.draw(ctx, frameOf(p.stateTicks), dx, dy, 1, b.facingLeft));
      } else {
        wrapped(level, fxX, fxY, 96, (dx, dy) => sprites.disappearing.draw(ctx, frameOf(p.stateTicks - RULES.outHitTicks), dx, dy));
      }
      break;
    case 'ghost': {
      ctx.globalAlpha = 0.3;
      const bob = Math.round(Math.sin(time * 2 + p.slot) * 3);
      wrapped(level, sx, sy + bob, 32, (dx, dy) => sheets.idle.draw(ctx, time * 20, dx, dy, 1, b.facingLeft));
      ctx.globalAlpha = 1;
      break;
    }
  }
}

/** Calls draw at x, y and, on wrapping levels, at the copies that show on the other side. */
function wrapped(level: Level, x: number, y: number, size: number, draw: (x: number, y: number) => void): void {
  const xs = level.wrapX ? [x - ARENA_W, x, x + ARENA_W] : [x];
  const ys = level.wrapY ? [y - ARENA_H, y, y + ARENA_H] : [y];
  for (const dy of ys) {
    for (const dx of xs) {
      if (dx > ARENA_W || dx + size < 0 || dy > ARENA_H || dy + size + 8 < 0) continue;
      draw(dx, dy);
    }
  }
}

/** A small arrow in the slot's color above the head, to tell the players apart. */
function drawSlotArrow(ctx: CanvasRenderingContext2D, cx: number, bottom: number, color: string): void {
  // A 7 px wide triangle pointing down, with a 1 px black outline. The tip is at `bottom`.
  const top = bottom - 4;
  ctx.fillStyle = '#000';
  ctx.fillRect(cx - 4, top - 1, 9, 1);
  for (let k = 0; k <= 4; k++) ctx.fillRect(cx - 4 + k, top + k, 9 - 2 * k, 1);
  ctx.fillStyle = color;
  for (let k = 0; k <= 3; k++) ctx.fillRect(cx - 3 + k, top + k, 7 - 2 * k, 1);
}

/** Interpolates between two positions, without sliding across the screen when one of them wrapped. */
function lerpWrapped(a: number, b: number, t: number, size: number): number {
  if (Math.abs(b - a) > size / 2) return b;
  return a + (b - a) * t;
}

function randomInt(lo: number, hi: number): number {
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}
