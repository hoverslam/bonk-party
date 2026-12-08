// Draws the arena: level background, terrain, platforms, traps, item boxes, power-ups, projectiles,
// players and effects (DESIGN.md 3.6, 5, 7.1, 11.1, 11.2).

import { RULES, playersOf, type Player, type World } from '../../shared/game.js';
import { HAZARDS, sawAt } from '../../shared/hazards.js';
import { ITEMS, itemSize, type PowerUp } from '../../shared/items.js';
import { ARENA_H, ARENA_W, COLS, ROWS, TILE, Tile, tileAt, type Level } from '../../shared/level.js';
import { PHYSICS, UPDATES_PER_SECOND, type Pose } from '../../shared/physics.js';
import { SLOT_COLORS } from '../common/slots.js';
import { loadImage, loadSheet, loadTheme, spriteUrl, themeUrl, type Manifest, type Sheet } from './assets.js';
import { ITEM_BLINK_FROM, RING_LIFETIME, type Effects } from './effects.js';
import type { PixelFont } from './font.js';
import { drawBackground } from './screens.js';
import { WIDTH } from './stage.js';
import { THEME, darkBackground, darkScene, rgba, withGlow } from './theme.js';

/** Where the 672 x 480 arena sits on the 960 x 540 canvas: centered, x 144 to 816. */
export const ARENA_X = (WIDTH - ARENA_W) / 2;
export const ARENA_Y = 30;

export type CharacterSheets = Record<Pose | 'hit', Sheet>;

export interface Sprites {
  font: PixelFont;
  characters: CharacterSheets[];
  appearing: Sheet;
  disappearing: Sheet;
  boxIdle: Sheet;
  boxHit: Sheet;
  boxBreak: Sheet;
  /** The look of each power-up: a fruit, or the spiked ball (5.2). */
  powerUps: Record<PowerUp, Sheet>;
  collected: Sheet;
  /** Traps (7.1). */
  saw: Sheet;
  trampolineIdle: Sheet;
  trampolineJump: Sheet;
  fallingOn: Sheet;
  fallingOff: Sheet;
}

export interface ArenaGfx {
  level: Level;
  /** Darkened: a theme's picture at the arena's size (scene), or a tile that scrolls (11.6, 11.7). */
  background: HTMLCanvasElement;
  scene: boolean;
  /** Terrain, platforms, spikes and the saws' chains: everything that doesn't move, drawn once when the level loads. */
  tiles: HTMLCanvasElement;
}

/** How a level looks: its theme's ground, platforms and background, or the level's own (11.7). */
interface Look {
  terrain: string;
  platforms: string;
  backgroundUrl: string;
  scene: boolean;
}

async function lookOf(manifest: Manifest, level: Level): Promise<Look> {
  const data = level.data;
  const theme = data.theme ? await loadTheme(data.theme) : null;
  if (data.theme && !theme) console.warn(`Level "${data.name}": theme "${data.theme}" not found`);
  const terrain = data.terrain ?? theme?.terrain ?? 'grass';
  const platforms = data.platforms ?? theme?.platforms ?? 'wood';
  const picture = theme?.backgrounds[data.background];
  if (data.theme && picture) return { terrain, platforms, backgroundUrl: themeUrl(data.theme, picture), scene: true };
  const tile = manifest.backgrounds[data.background] ?? manifest.backgrounds.Blue!;
  return { terrain, platforms, backgroundUrl: spriteUrl(manifest, tile), scene: false };
}

export async function loadArena(manifest: Manifest, level: Level): Promise<ArenaGfx> {
  const look = await lookOf(manifest, level);
  const [background, terrain, spikes, chain] = await Promise.all([
    loadImage(look.backgroundUrl),
    loadImage(spriteUrl(manifest, manifest.terrain.file)),
    loadSheet(manifest, manifest.sprites.spikes!),
    loadSheet(manifest, manifest.sprites.sawChain!),
  ]);
  return {
    level,
    background: look.scene ? darkScene(background, ARENA_W, ARENA_H) : darkBackground(background),
    scene: look.scene,
    tiles: renderTiles(manifest, level, look, terrain, spikes, chain),
  };
}

/**
 * Ground tiles are drawn as 2 x 2 pieces of 16 px from the style's 3 x 3 block, picked from the
 * neighbours: an edge where the neighbour is not ground. A block style draws its 32 x 32 block whole
 * on every tile. One-way platforms are a 16 x 5 strip with ends.
 */
function renderTiles(manifest: Manifest, level: Level, look: Look, terrain: HTMLImageElement, spikes: Sheet, chain: Sheet): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ARENA_W;
  canvas.height = ARENA_H;
  const ctx = canvas.getContext('2d')!;

  // The saws' routes as chain dots, behind everything (7.1).
  for (const saw of level.saws) {
    const pts = saw.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const steps = Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 16);
      for (let k = 0; k <= steps; k++) {
        const x = a.x + ((b.x - a.x) * k) / Math.max(1, steps);
        const y = a.y + ((b.y - a.y) * k) / Math.max(1, steps);
        withGlow(ctx, rgba(THEME.accent, 0.5), 4, () => chain.draw(ctx, 0, Math.round(x - chain.w / 2), Math.round(y - chain.h / 2)));
      }
    }
  }

  const cell = manifest.terrain.cell;
  const style = manifest.terrain.styles[look.terrain] ?? manifest.terrain.styles.grass!;
  const strip = manifest.terrain.platformStyles[look.platforms] ?? manifest.terrain.platformStyles.wood!;
  const ground = (c: number, r: number) => tileAt(level, c, r) === Tile.Solid;
  const platform = (c: number, r: number) => tileAt(level, c, r) === Tile.OneWay;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = tileAt(level, c, r);
      const x = c * TILE;
      const y = r * TILE;
      if (tile === Tile.Solid && style.block) {
        ctx.drawImage(terrain, style.col * cell, style.row * cell, TILE, TILE, x, y, TILE, TILE);
      } else if (tile === Tile.Solid) {
        for (const qy of [0, 1]) {
          for (const qx of [0, 1]) {
            const px = qx === 0 ? (ground(c - 1, r) ? 1 : 0) : ground(c + 1, r) ? 1 : 2;
            const py = qy === 0 ? (ground(c, r - 1) ? 1 : 0) : ground(c, r + 1) ? 1 : 2;
            ctx.drawImage(terrain, (style.col + px) * cell, (style.row + py) * cell, cell, cell, x + qx * cell, y + qy * cell, cell, cell);
          }
        }
      } else if (tile === Tile.OneWay) {
        // One-way platforms and spikes get a faint silver glow (11.6).
        const h = manifest.terrain.platformHeight;
        const left = platform(c - 1, r) ? 1 : 0;
        const right = platform(c + 1, r) ? 1 : 2;
        withGlow(ctx, rgba(THEME.accent, 0.8), 6, () => {
          ctx.drawImage(terrain, (strip.col + left) * cell, strip.row * cell, cell, h, x, y, cell, h);
          ctx.drawImage(terrain, (strip.col + right) * cell, strip.row * cell, cell, h, x + cell, y, cell, h);
        });
      } else if (tile === Tile.Spikes) {
        // Two spike sprites side by side on the tile's floor.
        withGlow(ctx, rgba(THEME.accent, 0.6), 6, () => {
          spikes.draw(ctx, 0, x, y + TILE - spikes.h);
          spikes.draw(ctx, 0, x + 16, y + TILE - spikes.h);
        });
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
  // The void around the arena, a thin glowing silver frame, and the level's background darkened (11.6).
  ctx.fillStyle = THEME.void;
  ctx.fillRect(0, 0, 960, 540);
  withGlow(ctx, rgba(THEME.accent, 0.7), 14, () => {
    ctx.fillStyle = THEME.accent;
    ctx.fillRect(ARENA_X - 1, ARENA_Y - 1, ARENA_W + 2, ARENA_H + 2);
  });

  ctx.save();
  ctx.beginPath();
  ctx.rect(ARENA_X, ARENA_Y, ARENA_W, ARENA_H);
  ctx.clip();
  if (gfx.scene) ctx.drawImage(gfx.background, ARENA_X, ARENA_Y);
  else drawBackground(ctx, gfx.background, time);
  ctx.translate(ARENA_X, ARENA_Y);

  // Screen crunch (3.6): squash vertically around the middle and shake. The POW shockwave only shakes.
  const crunch = fx.crunchAmount();
  const shake = Math.round(3 * crunch + 4 * fx.quakeAmount());
  ctx.translate(randomInt(-shake, shake), ARENA_H / 2 + randomInt(-shake, shake));
  if (crunch > 0) ctx.scale(1, 1 - 0.1 * crunch);
  ctx.translate(0, -ARENA_H / 2);

  ctx.drawImage(gfx.tiles, 0, 0);
  const level = world.level;
  const frameOf = (ticks: number) => Math.floor(ticks / TICKS_PER_FRAME);

  // Trampolines spring when used; falling platforms shake, drop and blink back in.
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (tileAt(gfx.level, c, r) !== Tile.Trampoline) continue;
      const age = fx.trampolines.get(`${c},${r}`);
      const sheet = age === undefined ? sprites.trampolineIdle : sprites.trampolineJump;
      sheet.draw(ctx, age === undefined ? 0 : frameOf(age), c * TILE + (TILE - sheet.w) / 2, (r + 1) * TILE - sheet.h);
    }
  }
  for (const f of world.platforms) {
    const x = f.col * TILE;
    const y = f.row * TILE;
    if (f.state === 'idle') sprites.fallingOn.draw(ctx, time * 20, x, y);
    else if (f.state === 'shaking') sprites.fallingOn.draw(ctx, time * 20, x + (Math.floor(f.ticks / 2) % 2 ? 1 : -1), y);
    else if (f.ticks < 60) sprites.fallingOff.draw(ctx, 0, x, Math.round(y + (PHYSICS.gravity / 2) * f.ticks * f.ticks));
    else if (f.ticks >= HAZARDS.fallReturn - 30 && Math.floor(f.ticks / 4) % 2 === 0) {
      ctx.globalAlpha = 0.5;
      sprites.fallingOn.draw(ctx, 0, x, y);
      ctx.globalAlpha = 1;
    }
  }

  for (const box of world.boxes) {
    if (box.state === 'broken') continue;
    const sheet = box.state === 'hit' ? sprites.boxHit : sprites.boxIdle;
    withGlow(ctx, rgba(THEME.accent, 0.7), 6, () =>
      sheet.draw(ctx, box.state === 'hit' ? frameOf(box.ticks) : 0, box.col * TILE + (TILE - sheet.w) / 2, box.row * TILE + (TILE - sheet.h) / 2),
    );
  }
  for (const d of fx.debris) sprites.boxBreak.draw(ctx, d.frame, Math.round(d.x), Math.round(d.y));

  // Loose power-ups, blinking before they disappear (5.1).
  for (const item of world.items) {
    if (item.ticks >= ITEM_BLINK_FROM && Math.floor(item.ticks / 4) % 2 === 0) continue;
    const sheet = sprites.powerUps[item.kind];
    const half = ITEMS.itemSize / 2;
    wrapped(level, Math.round(item.x + half - sheet.w / 2), Math.round(item.y + half - sheet.h / 2), sheet.w, (x, y) => sheet.draw(ctx, time * 20, x, y));
  }

  // Saws, between their last two positions like the players.
  for (const saw of level.saws) {
    const at = sawAt(saw, Math.max(0, world.sawTicks - 1 + alpha));
    const sheet = sprites.saw;
    withGlow(ctx, rgba(THEME.accent, 0.6), 8, () =>
      wrapped(level, Math.round(at.x - sheet.w / 2), Math.round(at.y - sheet.h / 2), sheet.w, (x, y) => sheet.draw(ctx, time * 20, x, y)),
    );
  }

  // Ghosts behind everyone else.
  const players = playersOf(world).sort((a, b) => Number(b.state === 'ghost') - Number(a.state === 'ghost'));
  for (const p of players) drawPlayer(ctx, level, sprites, p, alpha, time, world.tick);

  for (const shot of world.projectiles) {
    const size = itemSize(shot.kind);
    const x = Math.round(shot.x);
    const y = Math.round(shot.y);
    if (shot.kind === 'fireball') {
      wrapped(level, x, y, size, (dx, dy) => drawFireball(ctx, dx, dy, shot.ticks));
    } else {
      // Rolls: a quarter turn every 8 px travelled.
      const sheet = sprites.powerUps.spikedBall;
      const turn = Math.floor(shot.x / 8) % 4;
      wrapped(level, x + size / 2 - sheet.w / 2, y + size / 2 - sheet.h / 2, sheet.w, (dx, dy) => drawTurned(ctx, sheet, dx, dy, turn));
    }
  }

  for (const s of fx.sparkles) sprites.collected.draw(ctx, frameOf(s.age), Math.round(s.x - 16), Math.round(s.y - 16));
  for (const r of fx.rings) drawRing(ctx, r.x, r.y, 12 + r.age * 2, `rgba(217, 221, 232, ${1 - r.age / RING_LIFETIME})`);
  for (const popup of fx.popups) {
    const rise = Math.round((popup.age / popup.life) * 20);
    sprites.font.draw(ctx, popup.text, Math.round(popup.x), Math.round(popup.y - rise), { align: 'center', color: THEME.accent, glow: THEME.accent });
  }
  ctx.restore();
}

/** A small original fireball (not in the pack, 11.1): a flickering orange ball with a yellow core. */
function drawFireball(ctx: CanvasRenderingContext2D, x: number, y: number, ticks: number): void {
  const flicker = Math.floor(ticks / 3) % 2;
  ctx.fillStyle = '#c4302b';
  ctx.fillRect(x + 2, y, 6, 10);
  ctx.fillRect(x, y + 2, 10, 6);
  ctx.fillStyle = '#f7a531';
  ctx.fillRect(x + 2, y + 2, 6, 6);
  ctx.fillStyle = '#fff3a0';
  ctx.fillRect(x + 3 + flicker, y + 3, 3, 3);
}

/** Draws frame 0 of a sheet turned by quarter turns (pixel art stays sharp). */
function drawTurned(ctx: CanvasRenderingContext2D, sheet: Sheet, x: number, y: number, quarter: number): void {
  ctx.save();
  ctx.translate(x + sheet.w / 2, y + sheet.h / 2);
  ctx.rotate((quarter * Math.PI) / 2);
  sheet.draw(ctx, 0, -sheet.w / 2, -sheet.h / 2);
  ctx.restore();
}

/** A one-pixel circle, drawn pixel by pixel so it stays crisp. */
function drawRing(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.fillStyle = color;
  const steps = Math.ceil(r * 6);
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ctx.fillRect(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), 1, 1);
  }
}

// A 32 x 32 scratch canvas for tinting character frames (invincibility).
const tint = document.createElement('canvas');
tint.width = tint.height = 32;
const tintCtx = tint.getContext('2d')!;

function drawTinted(ctx: CanvasRenderingContext2D, sheet: Sheet, frame: number, x: number, y: number, flip: boolean, color: string): void {
  tintCtx.globalCompositeOperation = 'source-over';
  tintCtx.clearRect(0, 0, 32, 32);
  sheet.draw(tintCtx, frame, 0, 0, 1, flip);
  tintCtx.globalCompositeOperation = 'source-atop';
  tintCtx.globalAlpha = 0.6;
  tintCtx.fillStyle = color;
  tintCtx.fillRect(0, 0, 32, 32);
  tintCtx.globalAlpha = 1;
  ctx.drawImage(tint, x, y);
}

const TICKS_PER_FRAME = UPDATES_PER_SECOND / 20; // animations play at 20 fps (11.1)

function drawPlayer(ctx: CanvasRenderingContext2D, level: Level, sprites: Sprites, p: Player, alpha: number, time: number, tick: number): void {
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
      // Stunned by a POW: the Hit animation and stars over the head (11.1).
      const sheet = p.stunned > 0 ? sheets.hit : sheets[b.pose];
      const frame = p.stunned > 0 ? frameOf(p.stunned) : frameOf(b.poseTicks);
      // Invincible: a rainbow flash, blinking at the end (5.2).
      const rainbow = p.star > 0 && (p.star > ITEMS.starWarnTicks || Math.floor(p.star / 6) % 2 === 0);
      const hue = (tick * 24) % 360;
      wrapped(level, sx, sy, 32, (dx, dy) => {
        if (rainbow) drawTinted(ctx, sheet, frame, dx, dy, b.facingLeft, `hsl(${hue}, 100%, 60%)`);
        else sheet.draw(ctx, frame, dx, dy, 1, b.facingLeft);
        if (p.item === 'spikedBall') sprites.powerUps.spikedBall.draw(ctx, 0, dx + 2, dy - 22);
        if (p.shield > 0 && (p.shield > 120 || Math.floor(p.shield / 6) % 2 === 0)) {
          drawRing(ctx, dx + 16, dy + 32 - PHYSICS.height / 2, 19, 'rgba(217, 221, 232, 0.9)');
          drawRing(ctx, dx + 16, dy + 32 - PHYSICS.height / 2, 18, 'rgba(255, 255, 255, 0.5)');
        }
        if (p.stunned > 0) drawStunStars(ctx, dx + 16, dy + 2, tick);
        else drawSlotArrow(ctx, dx + 16, p.item === 'spikedBall' ? dy - 22 : dy, SLOT_COLORS[p.slot]!);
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

/** Three little stars circling over a stunned player's head (an original sprite, 11.1). */
function drawStunStars(ctx: CanvasRenderingContext2D, cx: number, cy: number, tick: number): void {
  for (let i = 0; i < 3; i++) {
    const a = tick / 8 + (i * Math.PI * 2) / 3;
    const x = Math.round(cx + Math.cos(a) * 10);
    const y = Math.round(cy + Math.sin(a) * 3);
    ctx.fillStyle = '#ffe14d';
    ctx.fillRect(x - 1, y, 3, 1);
    ctx.fillRect(x, y - 1, 1, 3);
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
