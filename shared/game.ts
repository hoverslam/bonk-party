// The game world and its rules (DESIGN.md 3.2-3.6): a level, the players in it, stomps,
// lives, deaths, respawns and the end of a round. Runs on the TV, one step per fixed update.

import { ARENA_H, ARENA_W, TILE, type Level } from './level.js';
import { PHYSICS, isOutOfArena, shiftX, spawnBody, stepBody, wrapBody, type Body, type Input } from './physics.js';
import { Button, SLOT_COUNT } from './protocol.js';

const SECOND = 60; // updates

export const RULES = {
  /** Lives at the start of a round (host setting later, 3.7). */
  lives: 5,
  /** A dead player reappears this long after the death (3.4)... */
  respawnTicks: 1.5 * SECOND,
  /** ...materializing during the last part of it (the Appearing animation: 7 frames at 20 fps). */
  appearTicks: 21,
  /** Invulnerable (and blinking) after appearing (3.4). */
  invulnerableTicks: 2 * SECOND,
  /** A stomp counts if the stomper's feet were at most this far below the victim's head (3.3). */
  stompTolerance: 4,
  /** Out of lives: the Hit pose for a moment, then the Desappearing animation, then a ghost. */
  outHitTicks: 18,
  vanishTicks: 21,
  /** Upward speed of the classic death bounce (3.6). */
  deathBounce: 7,
  /** Time between the last deciding death and the round results. */
  roundEndTicks: 1.5 * SECOND,
};

export type PlayerState = 'appearing' | 'alive' | 'dead' | 'vanishing' | 'ghost';

export interface Player {
  slot: number;
  body: Body;
  state: PlayerState;
  /** Updates since the state began. */
  stateTicks: number;
  lives: number;
  /** Updates of invulnerability left. */
  invulnerable: number;
  kills: number;
  deaths: number;
  /** Kills since the last death, and the best of those this round. */
  spree: number;
  bestStreak: number;
  /** Position of the death bounce while dead (arena px, not wrapped). */
  corpse: { x: number; y: number; vy: number } | null;
}

export type DeathCause = 'stomp' | 'fall';

export type GameEvent =
  | { type: 'spawn'; slot: number }
  | { type: 'appear'; slot: number }
  | { type: 'stomp'; killer: number; victim: number }
  | { type: 'bounce'; slot: number } // stomped an invulnerable player
  | { type: 'death'; slot: number; killer: number | null; cause: DeathCause; final: boolean }
  | { type: 'roundOver'; winner: number | null };

export interface Round {
  /** 'ending': the round is decided and results follow shortly. */
  phase: 'playing' | 'ending' | 'over';
  /** Winner's slot; null for a draw (or while playing). */
  winner: number | null;
  endTicks: number;
}

export interface World {
  level: Level;
  /** Indexed by slot; null where no player is in the round. */
  players: (Player | null)[];
  tick: number;
  random: () => number;
  /** What happened during the last step, for sound, effects and phones. */
  events: GameEvent[];
  round: Round;
  lives: number;
}

export interface WorldOptions {
  lives?: number;
  random?: () => number;
}

export function createWorld(level: Level, opts: WorldOptions = {}): World {
  return {
    level,
    players: Array.from({ length: SLOT_COUNT }, () => null),
    tick: 0,
    random: opts.random ?? Math.random,
    events: [],
    round: { phase: 'playing', winner: null, endTicks: 0 },
    lives: opts.lives ?? RULES.lives,
  };
}

/** Puts a player into the round: they materialize at a spawn point away from the others. */
export function addPlayer(world: World, slot: number): Player {
  const player: Player = {
    slot,
    body: spawnBody(0, 0),
    state: 'appearing',
    stateTicks: 0,
    lives: world.lives,
    invulnerable: 0,
    kills: 0,
    deaths: 0,
    spree: 0,
    bestStreak: 0,
    corpse: null,
  };
  world.players[slot] = player;
  beginAppearing(world, player);
  return player;
}

/** Players who are in the round (not null). */
export function playersOf(world: World): Player[] {
  return world.players.filter((p): p is Player => p !== null);
}

/** True for players who can touch and be touched. */
export function isActive(p: Player): boolean {
  return p.state === 'alive';
}

/** Advances the world by one update. inputs is indexed by slot. */
export function stepWorld(world: World, inputs: Input[]): void {
  world.tick++;
  world.events = [];
  const none: Input = { held: 0, jumpPressed: false };

  for (const p of playersOf(world)) {
    p.stateTicks++;
    switch (p.state) {
      case 'appearing':
        if (p.stateTicks >= RULES.appearTicks) {
          setState(p, 'alive');
          p.invulnerable = RULES.invulnerableTicks;
          world.events.push({ type: 'spawn', slot: p.slot });
        }
        break;
      case 'alive':
        stepBody(world.level, p.body, inputs[p.slot] ?? none);
        if (p.invulnerable > 0) p.invulnerable--;
        if (isOutOfArena(world.level, p.body)) kill(world, p, null, 'fall');
        break;
      case 'dead':
        if (p.corpse) {
          p.corpse.vy = Math.min(p.corpse.vy + PHYSICS.gravity, PHYSICS.maxFallSpeed);
          p.corpse.y += p.corpse.vy;
        }
        if (p.stateTicks >= RULES.respawnTicks - RULES.appearTicks) beginAppearing(world, p);
        break;
      case 'vanishing':
        if (p.stateTicks >= RULES.outHitTicks + RULES.vanishTicks) setState(p, 'ghost');
        break;
      case 'ghost':
        break;
    }
  }

  touchPlayers(world, inputs);
  updateRound(world);
}

// --- Players touching each other (3.3) ---------------------------------------------------------

function touchPlayers(world: World, inputs: Input[]): void {
  const { level } = world;
  const W = PHYSICS.width;
  const H = PHYSICS.height;
  const active = playersOf(world).filter(isActive);

  // First find every stomp, so two players stomping the same victim in the same update can be compared.
  const stomps = new Map<Player, Player>(); // victim -> stomper with the highest feet
  for (const a of active) {
    for (const b of active) {
      if (a === b || !overlapping(world, a.body, b.body)) continue;
      if (!isStomp(world, a.body, b.body)) continue;
      const current = stomps.get(b);
      if (!current || feetHigher(world, a.body, current.body)) stomps.set(b, a);
    }
  }
  for (const [victim, stomper] of stomps) {
    if (!isActive(stomper)) continue; // the stomper was itself stomped this update
    const held = inputs[stomper.slot]?.held ?? 0;
    stomper.body.vy = -(held & Button.Jump ? PHYSICS.stompBounce : PHYSICS.stompBounceShort);
    stomper.body.jumping = true;
    stomper.body.onGround = false;
    if (victim.invulnerable > 0) {
      world.events.push({ type: 'bounce', slot: stomper.slot });
    } else {
      world.events.push({ type: 'stomp', killer: stomper.slot, victim: victim.slot });
      kill(world, victim, stomper, 'stomp');
    }
  }

  // Everyone else who touches: from below, or from the side.
  const still = active.filter(isActive);
  for (let i = 0; i < still.length; i++) {
    for (let j = i + 1; j < still.length; j++) {
      const a = still[i]!.body;
      const b = still[j]!.body;
      if (!overlapping(world, a, b)) continue;
      const below = headBump(world, a, b) ? [a, b] : headBump(world, b, a) ? [b, a] : null;
      if (below) {
        // The lower player stops rising, the upper one gets bumped up a little. Nobody dies.
        const [low, high] = below as [Body, Body];
        low.y = high.y + H;
        low.vy = Math.max(low.vy, 0);
        low.jumping = false;
        high.vy = Math.min(high.vy, -PHYSICS.bumpSpeed);
        high.onGround = false;
        wrapBody(level, low);
        continue;
      }
      // Side by side: push apart, half each, and trade speeds as in a bump.
      const dx = delta(a.x, b.x, ARENA_W, level.wrapX);
      const push = (W - Math.abs(dx)) / 2 + 0.01;
      const dir = dx > 0 || (dx === 0 && i < j) ? 1 : -1; // direction from a to b
      shiftX(level, a, -dir * push);
      shiftX(level, b, dir * push);
      if ((b.vx - a.vx) * dir < 0) [a.vx, b.vx] = [b.vx, a.vx];
    }
  }
}

/** a lands on b: a is moving down and a's feet were at or above b's head in the previous update. */
function isStomp(world: World, a: Body, b: Body): boolean {
  if (a.vy <= 0) return false;
  const prevGap = delta(a.prevY, b.prevY, ARENA_H, world.level.wrapY) - PHYSICS.height; // b's head below a's feet
  return prevGap >= -RULES.stompTolerance;
}

/** a hits b from below: a is moving up and a's head was at or below b's feet in the previous update. */
function headBump(world: World, a: Body, b: Body): boolean {
  if (a.vy >= 0) return false;
  const prevGap = delta(b.prevY, a.prevY, ARENA_H, world.level.wrapY) - PHYSICS.height;
  return prevGap >= -RULES.stompTolerance;
}

function feetHigher(world: World, a: Body, b: Body): boolean {
  return delta(a.y, b.y, ARENA_H, world.level.wrapY) > 0;
}

function overlapping(world: World, a: Body, b: Body): boolean {
  const { wrapX, wrapY } = world.level;
  return Math.abs(delta(a.x, b.x, ARENA_W, wrapX)) < PHYSICS.width && Math.abs(delta(a.y, b.y, ARENA_H, wrapY)) < PHYSICS.height;
}

/** b - a, the short way round on a wrapping axis. */
function delta(a: number, b: number, size: number, wrap: boolean): number {
  let d = b - a;
  if (wrap) {
    if (d > size / 2) d -= size;
    else if (d < -size / 2) d += size;
  }
  return d;
}

// --- Deaths, respawns, the end of a round ---------------------------------------------------

function kill(world: World, victim: Player, killer: Player | null, cause: DeathCause): void {
  victim.lives = Math.max(0, victim.lives - 1);
  victim.deaths++;
  victim.spree = 0;
  if (killer) {
    killer.kills++;
    killer.spree++;
    killer.bestStreak = Math.max(killer.bestStreak, killer.spree);
  }
  const final = victim.lives === 0;
  world.events.push({ type: 'death', slot: victim.slot, killer: killer?.slot ?? null, cause, final });

  if (final) {
    setState(victim, 'vanishing');
    // Fell out of the arena: the ghost waits at a spawn point instead.
    if (cause === 'fall') placeAt(victim.body, pickSpawn(world, victim.slot));
  } else {
    setState(victim, 'dead');
    victim.corpse = cause === 'fall' ? null : { x: victim.body.x, y: victim.body.y, vy: -RULES.deathBounce };
  }
}

function beginAppearing(world: World, p: Player): void {
  const spawn = pickSpawn(world, p.slot);
  p.body = spawnBody(spawn.col, spawn.row, spawn.col * TILE >= ARENA_W / 2);
  p.corpse = null;
  setState(p, 'appearing');
  world.events.push({ type: 'appear', slot: p.slot });
}

function placeAt(b: Body, spawn: { col: number; row: number }): void {
  const fresh = spawnBody(spawn.col, spawn.row, b.facingLeft);
  b.x = b.prevX = fresh.x;
  b.y = b.prevY = fresh.y;
  b.vx = b.vy = 0;
}

function setState(p: Player, state: PlayerState): void {
  p.state = state;
  p.stateTicks = 0;
}

function updateRound(world: World): void {
  const round = world.round;
  if (round.phase === 'ending') {
    if (--round.endTicks <= 0) round.phase = 'over';
    return;
  }
  if (round.phase !== 'playing') return;
  const players = playersOf(world);
  if (players.length < 2) return; // a single player can practise, but can't win
  const left = players.filter((p) => p.lives > 0);
  if (left.length > 1) return;
  // One player left wins; nobody left (the last ones died in the same update) is a draw (3.5).
  round.phase = 'ending';
  round.winner = left[0]?.slot ?? null;
  round.endTicks = RULES.roundEndTicks;
  world.events.push({ type: 'roundOver', winner: round.winner });
}

/**
 * A spawn point chosen at random from those farthest from the living opponents (3.4).
 * "Farthest" is the distance to the nearest opponent, measured across wrapping edges.
 */
export function pickSpawn(world: World, slot: number): { col: number; row: number } {
  const { level } = world;
  const others = playersOf(world).filter((p) => p.slot !== slot && (p.state === 'alive' || p.state === 'appearing'));
  if (others.length === 0) return level.spawns[Math.floor(world.random() * level.spawns.length)]!;

  const scored = level.spawns.map((spawn) => {
    const sx = spawn.col * TILE + TILE / 2;
    const sy = spawn.row * TILE + TILE / 2;
    let nearest = Infinity;
    for (const p of others) {
      const dx = delta(sx, p.body.x + PHYSICS.width / 2, ARENA_W, level.wrapX);
      const dy = delta(sy, p.body.y + PHYSICS.height / 2, ARENA_H, level.wrapY);
      nearest = Math.min(nearest, Math.hypot(dx, dy));
    }
    return { spawn, nearest };
  });
  const best = Math.max(...scored.map((s) => s.nearest));
  // Within half a tile of the best counts as equally far.
  const candidates = scored.filter((s) => s.nearest >= best - TILE / 2);
  return candidates[Math.floor(world.random() * candidates.length)]!.spawn;
}
