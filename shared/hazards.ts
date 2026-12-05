// Hazards and moving level parts (DESIGN.md 3.2, 7.1): spikes and saws kill, falling platforms drop
// when stood on. Trampolines are part of the physics (physics.ts), since they only change movement.

import { ARENA_H, ARENA_W, COLS, ROWS, TILE, Tile, mod, tileAt, type Level, type SawPath } from './level.js';

const SECOND = 60; // updates

export const HAZARDS = {
  /**
   * The deadly part of a spike tile starts this far below the tile's top: the 16 px spike sprite stands
   * on the tile's floor and its tips are 7 px below the sprite's top.
   */
  spikeTop: 24,
  /** A saw is deadly within this radius of its center (the sprite is 38 x 38 with teeth). */
  sawRadius: 16,
  /** A falling platform drops 0.5 s after being stood on, and is back 4 s after it dropped. */
  fallDelay: SECOND / 2,
  fallReturn: 4 * SECOND,
};

/** Does the w x h box at x, y touch the deadly part of a spike tile? */
export function touchesSpikes(level: Level, x: number, y: number, w: number, h: number): boolean {
  const c0 = Math.floor(x / TILE);
  const c1 = Math.floor((x + w - 1e-6) / TILE);
  const r0 = Math.floor(y / TILE);
  const r1 = Math.floor((y + h - 1e-6) / TILE);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (tileAt(level, c, r) !== Tile.Spikes) continue;
      if (y + h > r * TILE + HAZARDS.spikeTop) return true;
    }
  }
  return false;
}

/** Where a saw's center is after it has moved for this many updates (it loops round its route). */
export function sawAt(saw: SawPath, ticks: number): { x: number; y: number } {
  let d = mod(ticks * saw.speed, saw.length);
  const pts = saw.points;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= seg && seg > 0) return { x: a.x + ((b.x - a.x) * d) / seg, y: a.y + ((b.y - a.y) * d) / seg };
    d -= seg;
  }
  return { ...pts[0]! };
}

/** Does the w x h box at x, y touch a saw, after the saws have moved for this many updates? */
export function touchesSaw(level: Level, ticks: number, x: number, y: number, w: number, h: number): boolean {
  const r = HAZARDS.sawRadius;
  for (const saw of level.saws) {
    const c = sawAt(saw, ticks);
    // Nearest point of the box to the saw's center, across wrapping edges.
    const dx = Math.max(0, Math.abs(wrapDelta(c.x, x + w / 2, ARENA_W, level.wrapX)) - w / 2);
    const dy = Math.max(0, Math.abs(wrapDelta(c.y, y + h / 2, ARENA_H, level.wrapY)) - h / 2);
    if (dx * dx + dy * dy < r * r) return true;
  }
  return false;
}

export interface FallingPlatform {
  col: number;
  row: number;
  /** idle: in place; shaking: stood on, about to drop; gone: dropped, coming back. */
  state: 'idle' | 'shaking' | 'gone';
  /** Updates since the state began. */
  ticks: number;
}

export function findFallingPlatforms(level: Level): FallingPlatform[] {
  const found: FallingPlatform[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) if (tileAt(level, col, row) === Tile.Falling) found.push({ col, row, state: 'idle', ticks: 0 });
  }
  return found;
}

function wrapDelta(a: number, b: number, size: number, wrap: boolean): number {
  let d = b - a;
  if (wrap) {
    if (d > size / 2) d -= size;
    else if (d < -size / 2) d += size;
  }
  return d;
}
