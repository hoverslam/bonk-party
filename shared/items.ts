// Item boxes, power-ups and projectiles (DESIGN.md 5): what they are and how they move.
// What happens when they touch players is in game.ts.

import { ARENA_H, COLS, ROWS, TILE, Tile, tileAt, type Level } from './level.js';
import { PHYSICS, sweepX, sweepY, wrapMover, type Mover } from './physics.js';

const SECOND = 60; // updates

export type PowerUp = 'life' | 'star' | 'doubleJump' | 'shield' | 'fireball' | 'spikedBall' | 'pow';
/** Power-ups that are stored and used with the Action button. */
export type ActiveItem = 'fireball' | 'spikedBall' | 'pow';

export interface PowerUpInfo {
  /** Stored and used with Action, instead of working right away. */
  active: boolean;
  /** Relative chance of coming out of a box (5.2). */
  weight: number;
  /** Pop-up text on pickup, in the pixel font. */
  callout: string;
  /** Name on the phone. */
  label: string;
  /** Uses of an active power-up. */
  uses: number;
}

export const POWER_UPS: Record<PowerUp, PowerUpInfo> = {
  life: { active: false, weight: 1, callout: 'EXTRA LIFE!', label: 'Extra life', uses: 0 },
  star: { active: false, weight: 0.7, callout: 'INVINCIBLE!', label: 'Invincible', uses: 0 },
  doubleJump: { active: false, weight: 2, callout: 'DOUBLE JUMP!', label: 'Double jump', uses: 0 },
  shield: { active: false, weight: 2, callout: 'SHIELD!', label: 'Shield', uses: 0 },
  fireball: { active: true, weight: 2, callout: 'FIREBALL!', label: 'Fireball', uses: 3 },
  spikedBall: { active: true, weight: 2, callout: 'SPIKED BALL!', label: 'Spiked ball', uses: 1 },
  pow: { active: true, weight: 1, callout: 'POW!', label: 'POW', uses: 1 },
};

export const ITEMS = {
  /** A box plays its Hit animation (3 frames at 20 fps), then breaks and lets the power-up out. */
  boxHitTicks: 9,
  /** Boxes come back after this long (Power-ups setting Normal; the setting comes with M7). */
  boxRespawnTicks: 15 * SECOND,
  /** A loose power-up disappears after 10 s (5.1)... */
  itemLifetime: 10 * SECOND,
  /** ...and blinks during the last part. */
  itemBlink: 2 * SECOND,
  itemSize: 16,
  itemSpeed: 1.5,
  itemPop: 4,
  maxLives: 10,
  starTicks: 5 * SECOND,
  /** The rainbow flash blinks during the last part, as a warning. */
  starWarnTicks: 1.5 * SECOND,
  shieldTicks: 15 * SECOND,
  /** After the shield pops, a short moment where nothing can hit the player again. */
  shieldGrace: 45,
  shieldBounceX: 4,
  shieldBounceY: 6,
  stunTicks: 2 * SECOND,
  fireballSize: 10,
  fireballSpeed: 5,
  fireballBounce: 4.5,
  fireballTicks: 2.5 * SECOND,
  fireCooldown: 12,
  ballSize: 22,
  ballThrowX: 4.5,
  ballThrowY: 6,
  ballRollSpeed: 3,
  ballRollTicks: 3 * SECOND,
};

export interface Box {
  col: number;
  row: number;
  /** idle: can be hit; hit: playing the hit animation; broken: gone until it comes back. */
  state: 'idle' | 'hit' | 'broken';
  ticks: number;
}

/** A power-up that came out of a box and slides along the ground. */
export interface Item extends Mover {
  id: number;
  kind: PowerUp;
  ticks: number;
}

export interface Projectile extends Mover {
  id: number;
  kind: 'fireball' | 'spikedBall';
  owner: number;
  ticks: number;
  /** Spiked ball: updates it has been rolling on the ground. */
  rolled: number;
}

export function itemSize(kind: Projectile['kind'] | 'item'): number {
  return kind === 'fireball' ? ITEMS.fireballSize : kind === 'spikedBall' ? ITEMS.ballSize : ITEMS.itemSize;
}

export function findBoxes(level: Level): Box[] {
  const boxes: Box[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) if (tileAt(level, col, row) === Tile.Box) boxes.push({ col, row, state: 'idle', ticks: 0 });
  }
  return boxes;
}

/** A random power-up, by weight. */
export function pickPowerUp(random: () => number): PowerUp {
  const kinds = Object.keys(POWER_UPS) as PowerUp[];
  const total = kinds.reduce((sum, k) => sum + POWER_UPS[k].weight, 0);
  let r = random() * total;
  for (const k of kinds) {
    r -= POWER_UPS[k].weight;
    if (r < 0) return k;
  }
  return kinds[kinds.length - 1]!;
}

/** Moves a loose power-up: it slides along the ground like a mushroom and turns at walls. */
export function moveItem(level: Level, item: Item): void {
  const size = ITEMS.itemSize;
  item.vy = Math.min(item.vy + PHYSICS.gravity, PHYSICS.maxFallSpeed);
  if (sweepX(level, item, size, size, item.vx)) item.vx = -item.vx;
  sweepY(level, item, size, size);
  wrapMover(level, item);
}

/** Moves a projectile one update. Returns false when it is gone (hit a wall, burnt out, rolled out). */
export function moveProjectile(level: Level, p: Projectile): boolean {
  const size = itemSize(p.kind);
  p.ticks++;
  p.vy = Math.min(p.vy + PHYSICS.gravity, PHYSICS.maxFallSpeed);
  const wall = sweepX(level, p, size, size, p.vx);
  const hit = sweepY(level, p, size, size);
  wrapMover(level, p);
  if (!level.wrapY && p.y > ARENA_H + TILE) return false;

  if (p.kind === 'fireball') {
    // Bounces along the floor until it hits a wall or burns out.
    if (wall) return false;
    if (hit === 'floor') p.vy = -ITEMS.fireballBounce;
    return p.ticks < ITEMS.fireballTicks;
  }
  // Spiked ball: flies in an arc, then rolls for 3 seconds, turning at walls.
  if (wall) p.vx = -p.vx;
  if (p.onGround) {
    if (p.rolled === 0) p.vx = Math.sign(p.vx || 1) * ITEMS.ballRollSpeed;
    p.rolled++;
  }
  return p.rolled < ITEMS.ballRollTicks;
}
