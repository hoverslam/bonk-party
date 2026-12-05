// Draws the arena: level background, terrain, platforms, item boxes and players (DESIGN.md 7.1, 11.1, 11.2).

import type { World } from '../../shared/game.js';
import { ARENA_H, ARENA_W, COLS, ROWS, TILE, Tile, tileAt, type Level } from '../../shared/level.js';
import { PHYSICS, UPDATES_PER_SECOND, type Body, type Pose } from '../../shared/physics.js';
import { SLOT_COLORS } from '../common/slots.js';
import { loadImage, spriteUrl, type Manifest, type Sheet } from './assets.js';
import { drawBackground } from './screens.js';

/** Where the 640 x 480 arena sits on the 960 x 540 canvas. */
export const ARENA_X = 160;
export const ARENA_Y = 30;

export type CharacterSheets = Record<Pose, Sheet>;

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
export function drawArena(ctx: CanvasRenderingContext2D, gfx: ArenaGfx, characters: CharacterSheets[], world: World, alpha: number, time: number): void {
  drawBackground(ctx, gfx.background, time);
  // Side panels: the HUD goes here.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillRect(0, 0, ARENA_X, 540);
  ctx.fillRect(ARENA_X + ARENA_W, 0, 960 - ARENA_X - ARENA_W, 540);

  ctx.save();
  ctx.beginPath();
  ctx.rect(ARENA_X, ARENA_Y, ARENA_W, ARENA_H);
  ctx.clip();
  ctx.translate(ARENA_X, ARENA_Y);
  ctx.drawImage(gfx.tiles, 0, 0);
  for (const b of gfx.boxes) ctx.drawImage(gfx.box, b.col * TILE + (TILE - gfx.box.width) / 2, b.row * TILE + (TILE - gfx.box.height) / 2);

  for (const player of world.players) {
    if (!player) continue;
    const sheets = characters[player.slot];
    if (sheets) drawPlayer(ctx, gfx.level, sheets, player.body, SLOT_COLORS[player.slot]!, alpha);
  }
  ctx.restore();
}

const TICKS_PER_FRAME = UPDATES_PER_SECOND / 20; // animations play at 20 fps (11.1)

function drawPlayer(ctx: CanvasRenderingContext2D, level: Level, sheets: CharacterSheets, b: Body, color: string, alpha: number): void {
  const x = Math.round(lerpWrapped(b.prevX, b.x, alpha, ARENA_W));
  const y = Math.round(lerpWrapped(b.prevY, b.y, alpha, ARENA_H));
  // The 32 x 32 frame sits bottom-centered on the hitbox.
  const sx = x - (32 - PHYSICS.width) / 2;
  const sy = y + PHYSICS.height - 32;
  const sheet = sheets[b.pose];
  const frame = Math.floor(b.poseTicks / TICKS_PER_FRAME);

  // Near a wrapping edge the player shows on both sides.
  const xs = level.wrapX ? [sx - ARENA_W, sx, sx + ARENA_W] : [sx];
  const ys = level.wrapY ? [sy - ARENA_H, sy, sy + ARENA_H] : [sy];
  for (const dy of ys) {
    for (const dx of xs) {
      if (dx > ARENA_W || dx < -40 || dy > ARENA_H || dy < -48) continue;
      sheet.draw(ctx, frame, dx, dy, 1, b.facingLeft);
      drawSlotArrow(ctx, dx + 16, dy, color);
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
