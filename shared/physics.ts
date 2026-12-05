// Player movement and tile collision (DESIGN.md 4). Runs at a fixed 60 updates per second.
// All speeds are in pixels per update.

import { Button } from './protocol.js';
import { ARENA_H, ARENA_W, TILE, isPlatform, isSolid, mod, tileAt, type Level } from './level.js';

export const UPDATES_PER_SECOND = 60;

export const PHYSICS = {
  walkSpeed: 4.0,
  acceleration: 0.5,
  groundFriction: 0.2,
  airFriction: 0.06,
  jumpSpeed: 9.6,
  gravity: 0.4,
  /** Letting go of Jump while rising faster than this cuts the speed to it (variable jump height). */
  releaseSpeed: 5.0,
  maxFallSpeed: 16.0,
  /** Hitbox, bottom-centered in the 32 x 32 sprite frame. */
  width: 20,
  height: 26,
  /** Bounce after a stomp (3.3): holding Jump gives the full bounce, otherwise the short one. */
  stompBounce: 9.6,
  stompBounceShort: 5.0,
  /** Upward speed given to a player hit from below (3.3). */
  bumpSpeed: 3.0,
  /**
   * Not in the design's table: small timing windows that make jumps forgiving over a phone connection.
   * A Jump press this many updates before landing still jumps when the player lands...
   */
  jumpBufferUpdates: 6,
  /** ...and a jump this many updates after walking off an edge still counts as from the ground. */
  coyoteUpdates: 5,
};

/** A full jump must rise at least this far, or the level rules break (DESIGN.md 4). */
export const MIN_JUMP_HEIGHT = 109;

export type Pose = 'idle' | 'run' | 'jump' | 'fall';

export interface Body {
  /** Hitbox top-left corner in arena pixels. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Position before the last update, for smooth drawing between updates. */
  prevX: number;
  prevY: number;
  onGround: boolean;
  facingLeft: boolean;
  pose: Pose;
  /** Updates since the pose changed, for animation frames. */
  poseTicks: number;
  /** Rising from the player's own jump: letting go of Jump cuts the jump short. */
  jumping: boolean;
  jumpBuffer: number;
  coyote: number;
}

export interface Input {
  /** Buttons held now (see Button). */
  held: number;
  /** Jump was pressed since the last update, even if already released again. */
  jumpPressed: boolean;
}

const EPS = 1e-6;

/** A body standing on the spawn tile (the `S` tile, above a surface). */
export function spawnBody(col: number, row: number, facingLeft = false): Body {
  const x = col * TILE + (TILE - PHYSICS.width) / 2;
  const y = (row + 1) * TILE - PHYSICS.height;
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    prevX: x,
    prevY: y,
    onGround: false,
    facingLeft,
    pose: 'idle',
    poseTicks: 0,
    jumping: false,
    jumpBuffer: 0,
    coyote: 0,
  };
}

/** Moves a body by one update. */
export function stepBody(level: Level, b: Body, input: Input): void {
  const P = PHYSICS;
  b.prevX = b.x;
  b.prevY = b.y;
  const left = (input.held & Button.Left) !== 0;
  const right = (input.held & Button.Right) !== 0;
  const dir = left === right ? 0 : left ? -1 : 1;

  // Horizontal: accelerate while a direction is held, otherwise slow down by friction.
  if (dir !== 0) {
    b.vx = clamp(b.vx + dir * P.acceleration, -P.walkSpeed, P.walkSpeed);
    b.facingLeft = dir < 0;
  } else {
    const friction = b.onGround ? P.groundFriction : P.airFriction;
    b.vx = Math.abs(b.vx) <= friction ? 0 : b.vx - Math.sign(b.vx) * friction;
  }

  // Jump, or with Down held on a one-way platform, drop through it.
  if (input.jumpPressed) b.jumpBuffer = P.jumpBufferUpdates;
  if (b.jumpBuffer > 0 && (b.onGround || b.coyote > 0)) {
    b.jumpBuffer = 0;
    b.coyote = 0;
    if ((input.held & Button.Down) !== 0 && b.onGround && standingOnPlatformOnly(level, b)) {
      b.y += 1; // below the platform's top edge, so it no longer catches the feet
    } else {
      b.vy = -P.jumpSpeed;
      b.jumping = true;
    }
    b.onGround = false;
  } else if (b.jumpBuffer > 0) {
    b.jumpBuffer--;
  }
  if (b.jumping && (input.held & Button.Jump) === 0 && b.vy < -P.releaseSpeed) b.vy = -P.releaseSpeed;

  b.vy = Math.min(b.vy + P.gravity, P.maxFallSpeed);
  if (b.vy >= 0) b.jumping = false;

  if (moveX(level, b, b.vx)) b.vx = 0;
  moveY(level, b);
  b.coyote = b.onGround ? P.coyoteUpdates : Math.max(0, b.coyote - 1);
  wrapBody(level, b);

  const pose: Pose = b.onGround ? (dir !== 0 || Math.abs(b.vx) > 0.5 ? 'run' : 'idle') : b.vy < 0 ? 'jump' : 'fall';
  if (pose !== b.pose) {
    b.pose = pose;
    b.poseTicks = 0;
  } else {
    b.poseTicks++;
  }
}

/** Below the bottom of a level without vertical wrap: out of the arena. */
export function isOutOfArena(level: Level, b: Body): boolean {
  return !level.wrapY && b.y > ARENA_H + TILE;
}

/** Moves a body sideways by dx (less than one tile), stopping at walls. Used when players push each other. */
export function shiftX(level: Level, b: Body, dx: number): void {
  moveX(level, b, dx);
  wrapBody(level, b);
}

/** Keeps the position inside the arena on wrapping levels. */
export function wrapBody(level: Level, b: Body): void {
  if (level.wrapX) b.x = mod(b.x, ARENA_W);
  if (level.wrapY) b.y = mod(b.y, ARENA_H);
}

/** Moves by dx and returns true if a wall stopped the body. */
function moveX(level: Level, b: Body, dx: number): boolean {
  if (dx === 0) return false;
  b.x += dx;
  const r0 = Math.floor(b.y / TILE);
  const r1 = Math.floor((b.y + PHYSICS.height - EPS) / TILE);
  const col = dx > 0 ? Math.floor((b.x + PHYSICS.width - EPS) / TILE) : Math.floor(b.x / TILE);
  for (let r = r0; r <= r1; r++) {
    if (!isSolid(tileAt(level, col, r))) continue;
    b.x = dx > 0 ? col * TILE - PHYSICS.width : (col + 1) * TILE;
    return true;
  }
  return false;
}

function moveY(level: Level, b: Body): void {
  const prevBottom = b.y + PHYSICS.height;
  b.y += b.vy;
  b.onGround = false;
  const c0 = Math.floor(b.x / TILE);
  const c1 = Math.floor((b.x + PHYSICS.width - EPS) / TILE);

  if (b.vy > 0) {
    // Speeds stay below one tile per update, so only the row the feet just entered can be hit.
    const row = Math.floor((b.y + PHYSICS.height - EPS) / TILE);
    const top = row * TILE;
    for (let c = c0; c <= c1; c++) {
      const tile = tileAt(level, c, row);
      if (isSolid(tile) || (isPlatform(tile) && prevBottom <= top + EPS)) {
        b.y = top - PHYSICS.height;
        b.vy = 0;
        b.onGround = true;
        return;
      }
    }
  } else if (b.vy < 0) {
    const row = Math.floor(b.y / TILE);
    for (let c = c0; c <= c1; c++) {
      if (isSolid(tileAt(level, c, row))) {
        b.y = (row + 1) * TILE; // head bump
        b.vy = 0;
        b.jumping = false;
        return;
      }
    }
  }
}

/** True if everything under the feet is a one-way platform (so Down + Jump can drop through). */
function standingOnPlatformOnly(level: Level, b: Body): boolean {
  const row = Math.floor((b.y + PHYSICS.height + 1) / TILE);
  const c0 = Math.floor(b.x / TILE);
  const c1 = Math.floor((b.x + PHYSICS.width - EPS) / TILE);
  let platform = false;
  for (let c = c0; c <= c1; c++) {
    const tile = tileAt(level, c, row);
    if (isSolid(tile)) return false;
    if (isPlatform(tile)) platform = true;
  }
  return platform;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
