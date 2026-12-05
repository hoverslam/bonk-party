// The game world: a level and the players in it. Runs on the TV, one step per fixed update.

import { ARENA_H, ARENA_W, TILE, type Level } from './level.js';
import { isOutOfArena, spawnBody, stepBody, type Body, type Input } from './physics.js';
import { SLOT_COUNT } from './protocol.js';

export interface Player {
  slot: number;
  body: Body;
}

export interface World {
  level: Level;
  /** Indexed by slot; null where no player is in the arena. */
  players: (Player | null)[];
  tick: number;
  random: () => number;
}

export function createWorld(level: Level, random: () => number = Math.random): World {
  return { level, players: Array.from({ length: SLOT_COUNT }, () => null), tick: 0, random };
}

/** Puts a player into the arena at a spawn point away from the others. */
export function addPlayer(world: World, slot: number): Player {
  const spawn = pickSpawn(world, slot);
  const body = spawnBody(spawn.col, spawn.row, spawn.col * TILE >= ARENA_W / 2);
  const player: Player = { slot, body };
  world.players[slot] = player;
  return player;
}

export function removePlayer(world: World, slot: number): void {
  world.players[slot] = null;
}

/** Advances the world by one update. inputs is indexed by slot. */
export function stepWorld(world: World, inputs: Input[]): void {
  world.tick++;
  for (const player of world.players) {
    if (!player) continue;
    stepBody(world.level, player.body, inputs[player.slot] ?? { held: 0, jumpPressed: false });
    // Falling out of a level without vertical wrap: back to a spawn point.
    // Lives and deaths replace this with the real rules (DESIGN.md 3.2).
    if (isOutOfArena(world.level, player.body)) addPlayer(world, player.slot);
  }
}

/**
 * A spawn point chosen at random from those farthest from the other players (DESIGN.md 3.4).
 * "Farthest" is the distance to the nearest other player, measured across wrapping edges.
 */
export function pickSpawn(world: World, slot: number): { col: number; row: number } {
  const { level } = world;
  const others = world.players.filter((p): p is Player => p !== null && p.slot !== slot);
  if (others.length === 0) return level.spawns[Math.floor(world.random() * level.spawns.length)]!;

  const scored = level.spawns.map((spawn) => {
    const sx = spawn.col * TILE + TILE / 2;
    const sy = spawn.row * TILE + TILE / 2;
    let nearest = Infinity;
    for (const p of others) nearest = Math.min(nearest, distance(level, sx, sy, p.body.x + 10, p.body.y + 13));
    return { spawn, nearest };
  });
  const best = Math.max(...scored.map((s) => s.nearest));
  // Within half a tile of the best counts as equally far.
  const candidates = scored.filter((s) => s.nearest >= best - TILE / 2);
  return candidates[Math.floor(world.random() * candidates.length)]!.spawn;
}

function distance(level: Level, x1: number, y1: number, x2: number, y2: number): number {
  let dx = Math.abs(x1 - x2);
  let dy = Math.abs(y1 - y2);
  if (level.wrapX) dx = Math.min(dx, ARENA_W - dx);
  if (level.wrapY) dy = Math.min(dy, ARENA_H - dy);
  return Math.hypot(dx, dy);
}
