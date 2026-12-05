// Player movement and tile collision (DESIGN.md 4). Runs at a fixed 60 updates per second.
// All speeds are in pixels per update.

import { Button } from './protocol.js';
import { ARENA_H, ARENA_W, COLS, ROWS, TILE, Tile, isPlatform, isSolid, mod, tileAt, type Level } from './level.js';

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
  /** Launch speed off a trampoline: about 7 tiles high (DESIGN.md 4). */
  trampolineSpeed: 13.6,
};

/** The trampoline's pad is this far below the top of its tile (the 28 x 28 sprite stands on the tile's floor). */
export const TRAMPOLINE_TOP = 21;

/** A full jump must rise at least this far, or the level rules break (DESIGN.md 4). */
export const MIN_JUMP_HEIGHT = 109;

export type Pose = 'idle' | 'run' | 'jump' | 'fall' | 'doubleJump';

/** Updates the Double Jump animation plays (6 frames at 20 fps). */
export const DOUBLE_JUMP_SPIN = 18;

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
  /** Jumps allowed in mid-air (the Double jump power-up, 5.2), and how many are left until landing. */
  airJumps: number;
  airJumpsLeft: number;
  /** Updates left of the Double Jump animation. */
  spin: number;
  /** Jumped off the ground during the last update (for the jump sound). */
  jumped: boolean;
  /** The tile the head hit during the last update (item boxes are hit from below, 5.1), or null. */
  bumped: { col: number; row: number } | null;
  /** The trampoline the body bounced off during the last update, or null. */
  trampoline: { col: number; row: number } | null;
}

export interface Input {
  /** Buttons held now (see Button). */
  held: number;
  /** Jump was pressed since the last update, even if already released again. */
  jumpPressed: boolean;
  /** Action was pressed since the last update (use the stored power-up, 10.1). */
  actionPressed?: boolean;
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
    airJumps: 0,
    airJumpsLeft: 0,
    spin: 0,
    jumped: false,
    bumped: null,
    trampoline: null,
  };
}

/** Moves a body by one update. */
export function stepBody(level: Level, b: Body, input: Input): void {
  const P = PHYSICS;
  b.prevX = b.x;
  b.prevY = b.y;
  if (b.spin > 0) b.spin--;
  b.jumped = false;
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

  // Jump, or with Down held on a one-way platform, drop through it. In mid-air, a double jump if there's one left.
  if (input.jumpPressed) b.jumpBuffer = P.jumpBufferUpdates;
  if (input.jumpPressed && !b.onGround && b.coyote === 0 && b.airJumpsLeft > 0) {
    b.airJumpsLeft--;
    b.jumpBuffer = 0;
    b.vy = -P.jumpSpeed;
    b.jumping = true;
    b.spin = DOUBLE_JUMP_SPIN;
  } else if (b.jumpBuffer > 0 && (b.onGround || b.coyote > 0)) {
    b.jumpBuffer = 0;
    b.coyote = 0;
    if ((input.held & Button.Down) !== 0 && b.onGround && standingOnPlatformOnly(level, b)) {
      b.y += 1; // below the platform's top edge, so it no longer catches the feet
    } else {
      b.vy = -P.jumpSpeed;
      b.jumping = true;
      b.jumped = true;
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
  if (b.trampoline) {
    // Launched: no jump to cut short, and a double jump is available again.
    b.vy = -P.trampolineSpeed;
    b.onGround = false;
    b.jumping = false;
    b.coyote = 0;
    b.airJumpsLeft = b.airJumps;
  }
  b.coyote = b.onGround ? P.coyoteUpdates : Math.max(0, b.coyote - 1);
  if (b.onGround) {
    b.airJumpsLeft = b.airJumps;
    b.spin = 0;
  }
  wrapBody(level, b);

  const pose: Pose = b.onGround
    ? dir !== 0 || Math.abs(b.vx) > 0.5
      ? 'run'
      : 'idle'
    : b.spin > 0
      ? 'doubleJump'
      : b.vy < 0
        ? 'jump'
        : 'fall';
  if (pose !== b.pose) {
    b.pose = pose;
    b.poseTicks = 0;
  } else {
    b.poseTicks++;
  }
}

/** Below the bottom of a level without vertical wrap: out of the arena. */
export function isOutOfArena(level: Level, b: { y: number }): boolean {
  return !level.wrapY && b.y > ARENA_H + TILE;
}

/** Moves a body sideways by dx (less than one tile), stopping at walls. Used when players push each other. */
export function shiftX(level: Level, b: Body, dx: number): void {
  moveX(level, b, dx);
  wrapBody(level, b);
}

/** Keeps the position inside the arena on wrapping levels. */
export function wrapBody(level: Level, b: Body): void {
  wrapMover(level, b);
}

/** Moves by dx and returns true if a wall stopped the body. */
function moveX(level: Level, b: Body, dx: number): boolean {
  return sweepX(level, b, PHYSICS.width, PHYSICS.height, dx);
}

function moveY(level: Level, b: Body): void {
  b.bumped = null;
  b.trampoline = null;
  const hit = sweepY(level, b, PHYSICS.width, PHYSICS.height);
  if (hit === 'ceiling') b.jumping = false;
}

/** Anything that moves through the level: players, power-ups, fireballs, spiked balls. */
export interface Mover {
  x: number;
  y: number;
  vx: number;
  vy: number;
  onGround: boolean;
  bumped?: { col: number; row: number } | null;
  trampoline?: { col: number; row: number } | null;
}

/**
 * Moves a w x h box sideways by dx (less than one tile), stopping at walls. Returns true if it hit one.
 * Doesn't wrap; call wrapMover afterwards.
 */
export function sweepX(level: Level, m: Mover, w: number, h: number, dx: number): boolean {
  if (dx === 0) return false;
  m.x += dx;
  const r0 = Math.floor(m.y / TILE);
  const r1 = Math.floor((m.y + h - EPS) / TILE);
  const col = dx > 0 ? Math.floor((m.x + w - EPS) / TILE) : Math.floor(m.x / TILE);
  for (let r = r0; r <= r1; r++) {
    if (!isSolid(tileAt(level, col, r))) continue;
    m.x = dx > 0 ? col * TILE - w : (col + 1) * TILE;
    return true;
  }
  return false;
}

/**
 * Moves a w x h box down or up by its vy: lands on ground, platforms and trampoline pads, stops under
 * ceilings. Sets onGround, stops vy, and records the ceiling tile in `bumped` and the trampoline in
 * `trampoline` (players bounce off it, everything else rests on it).
 */
export function sweepY(level: Level, m: Mover, w: number, h: number): 'floor' | 'ceiling' | null {
  const prevBottom = m.y + h;
  m.y += m.vy;
  m.onGround = false;
  const c0 = Math.floor(m.x / TILE);
  const c1 = Math.floor((m.x + w - EPS) / TILE);

  if (m.vy > 0) {
    // Trampoline pads sit inside their tile: check every row the bottom passed through.
    const bottom = m.y + h;
    for (let row = Math.floor(prevBottom / TILE); row <= Math.floor((bottom - EPS) / TILE); row++) {
      const pad = row * TILE + TRAMPOLINE_TOP;
      if (prevBottom > pad + EPS || bottom < pad) continue;
      for (let c = c0; c <= c1; c++) {
        if (tileAt(level, c, row) !== Tile.Trampoline) continue;
        m.y = pad - h;
        m.vy = 0;
        m.onGround = true;
        if ('trampoline' in m) m.trampoline = { col: level.wrapX ? mod(c, COLS) : c, row: level.wrapY ? mod(row, ROWS) : row };
        return 'floor';
      }
    }
    // Speeds stay below one tile per update, so only the row the bottom just entered can be hit.
    const row = Math.floor((m.y + h - EPS) / TILE);
    const top = row * TILE;
    for (let c = c0; c <= c1; c++) {
      const tile = tileAt(level, c, row);
      if (isSolid(tile) || (isPlatform(tile) && prevBottom <= top + EPS)) {
        m.y = top - h;
        m.vy = 0;
        m.onGround = true;
        return 'floor';
      }
    }
  } else if (m.vy < 0) {
    const row = Math.floor(m.y / TILE);
    // The tile most above the middle counts as hit (for item boxes).
    const mid = Math.floor((m.x + w / 2) / TILE);
    let hit: number | null = null;
    for (let c = c0; c <= c1; c++) if (isSolid(tileAt(level, c, row)) && (hit === null || c === mid)) hit = c;
    if (hit !== null) {
      m.y = (row + 1) * TILE;
      m.vy = 0;
      if ('bumped' in m) m.bumped = { col: level.wrapX ? mod(hit, COLS) : hit, row: level.wrapY ? mod(row, ROWS) : row };
      return 'ceiling';
    }
  }
  return null;
}

/** Keeps a mover inside the arena on wrapping levels. */
export function wrapMover(level: Level, m: Mover): void {
  if (level.wrapX) m.x = mod(m.x, ARENA_W);
  if (level.wrapY) m.y = mod(m.y, ARENA_H);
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
