// Game rules (DESIGN.md 3.2-3.5): stomps, lives, respawning, winning.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { RULES, addPlayer, createWorld, pickSpawn, stepWorld, type GameEvent, type Player, type World } from '../shared/game.js';
import { TILE, parseLevel, type Level, type LevelData } from '../shared/level.js';
import { PHYSICS, spawnBody, type Input } from '../shared/physics.js';
import { Button } from '../shared/protocol.js';

const EMPTY = '.....................';
const FLOOR = '#####################';

function level(rows: string[], wrapY = false): Level {
  const map = [...Array.from({ length: 15 - rows.length }, () => EMPTY), ...rows];
  if (!map.some((r) => r.includes('S'))) map[0] = 'S' + EMPTY.slice(1);
  return parseLevel({ name: 'test', background: 'Blue', terrain: 'grass', platforms: 'wood', music: 'level1', wrapX: true, wrapY, map });
}

/** A player that is already in play (not materializing, not invulnerable) at a position. */
function alive(world: World, slot: number, x: number, y: number, lives = 5): Player {
  const p = addPlayer(world, slot);
  p.state = 'alive';
  p.stateTicks = 0;
  p.invulnerable = 0;
  p.lives = lives;
  Object.assign(p.body, { x, y, prevX: x, prevY: y, vx: 0, vy: 0 });
  return p;
}

const IDLE: Input = { held: 0, jumpPressed: false };

/** Runs updates and collects all events. inputs: by slot, held the whole time (jump pressed on the first update). */
function run(world: World, n: number, held: number[] = []): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < n; i++) {
    stepWorld(
      world,
      [0, 1, 2, 3].map((s) => ({ held: held[s] ?? 0, jumpPressed: i === 0 && ((held[s] ?? 0) & Button.Jump) !== 0 })),
    );
    events.push(...world.events);
  }
  return events;
}

const FLOOR_Y = 14 * TILE - PHYSICS.height; // body y when standing on the floor row

describe('Stomping', () => {
  test('landing on a head kills, the stomper bounces and gets the kill', () => {
    const world = createWorld(level([FLOOR]));
    const victim = alive(world, 1, 160, FLOOR_Y);
    const stomper = alive(world, 0, 162, FLOOR_Y - 60);
    let bounce = 0;
    const events: GameEvent[] = [];
    for (let i = 0; i < 40 && victim.state === 'alive'; i++) {
      stepWorld(world, [IDLE, IDLE]);
      events.push(...world.events);
      bounce = stomper.body.vy;
    }
    assert.equal(victim.state, 'dead');
    assert.equal(victim.lives, RULES.lives - 1);
    assert.equal(stomper.kills, 1);
    assert.equal(bounce, -PHYSICS.stompBounceShort, 'short bounce without Jump held');
    assert.deepEqual(
      events.find((e) => e.type === 'death'),
      { type: 'death', slot: 1, killer: 0, cause: 'stomp', final: false },
    );
  });

  test('holding Jump gives the full bounce', () => {
    const world = createWorld(level([FLOOR]));
    const victim = alive(world, 1, 160, FLOOR_Y);
    const stomper = alive(world, 0, 162, FLOOR_Y - 60);
    let bounce = 0;
    for (let i = 0; i < 40 && victim.state === 'alive'; i++) {
      stepWorld(world, [{ held: Button.Jump, jumpPressed: false }, IDLE]);
      bounce = stomper.body.vy;
    }
    assert.equal(bounce, -PHYSICS.stompBounce);
  });

  test('running into each other pushes apart without damage', () => {
    const world = createWorld(level([FLOOR]));
    const a = alive(world, 0, 100, FLOOR_Y);
    const b = alive(world, 1, 200, FLOOR_Y);
    const events = run(world, 90, [Button.Right, Button.Left]);
    assert.ok(!events.some((e) => e.type === 'death'));
    assert.ok(Math.abs(b.body.x - a.body.x) >= PHYSICS.width - 0.5, `overlap: ${a.body.x} / ${b.body.x}`);
  });

  test('hitting a player from below bumps them up; nobody dies', () => {
    const world = createWorld(level(['....===..............', EMPTY, EMPTY, FLOOR]));
    const top = alive(world, 1, 5 * TILE + 6, 11 * TILE - PHYSICS.height); // on the platform
    const low = alive(world, 0, 5 * TILE + 6, FLOOR_Y);
    let bumped = false;
    const events: GameEvent[] = [];
    for (let i = 0; i < 90; i++) {
      stepWorld(world, [{ held: Button.Jump, jumpPressed: i === 0 }, IDLE]);
      events.push(...world.events);
      if (top.body.vy <= -PHYSICS.bumpSpeed) bumped = true;
    }
    assert.ok(bumped, 'the upper player was bumped up');
    assert.ok(!events.some((e) => e.type === 'death'));
    assert.equal(low.state, 'alive');
    assert.equal(top.state, 'alive');
  });

  test('two stomps on one victim in the same update: the higher feet get the kill', () => {
    const world = createWorld(level([FLOOR]));
    const victim = alive(world, 2, 160, FLOOR_Y);
    const high = alive(world, 0, 154, FLOOR_Y - PHYSICS.height - 1);
    const low = alive(world, 1, 166, FLOOR_Y - PHYSICS.height + 2);
    high.body.vy = low.body.vy = 2;
    const events = run(world, 1);
    assert.deepEqual(
      events.filter((e) => e.type === 'stomp'),
      [{ type: 'stomp', killer: 0, victim: 2 }],
    );
    assert.equal(victim.state, 'dead');
  });

  test('an invulnerable player can not be stomped, but the stomper still bounces', () => {
    const world = createWorld(level([FLOOR]));
    const victim = alive(world, 1, 160, FLOOR_Y);
    victim.invulnerable = 100;
    const stomper = alive(world, 0, 162, FLOOR_Y - 60);
    const events = run(world, 30);
    assert.ok(events.some((e) => e.type === 'bounce' && e.slot === 0));
    assert.equal(victim.state, 'alive');
    assert.equal(victim.lives, RULES.lives);
    assert.equal(stomper.kills, 0);
  });
});

describe('Lives and respawning', () => {
  test('a dead player reappears 1.5 s later and is invulnerable for 2 s', () => {
    const world = createWorld(level([FLOOR]), { random: () => 0 });
    const victim = alive(world, 1, 160, FLOOR_Y);
    alive(world, 0, 162, FLOOR_Y - 60);
    let deathTick = -1;
    let aliveTick = -1;
    for (let i = 0; i < 200 && aliveTick < 0; i++) {
      stepWorld(world, [IDLE, IDLE]);
      if (deathTick < 0 && victim.state === 'dead') deathTick = world.tick;
      if (deathTick >= 0 && victim.state === 'alive') aliveTick = world.tick;
    }
    assert.equal(aliveTick - deathTick, RULES.respawnTicks);
    assert.equal(victim.invulnerable, RULES.invulnerableTicks); // starts counting down from the next update
  });

  test('falling out of a level without vertical wrap costs a life, with no killer', () => {
    const world = createWorld(level([EMPTY]));
    const p = alive(world, 0, 100, 400);
    alive(world, 1, 400, 0).body.y = -10_000; // far away, also falling, but much later
    const events = run(world, 60);
    assert.deepEqual(
      events.find((e) => e.type === 'death'),
      { type: 'death', slot: 0, killer: null, cause: 'fall', final: false },
    );
    assert.equal(p.lives, RULES.lives - 1);
  });

  test('the last life lost: vanish, then a ghost, and the other player wins the round', () => {
    const world = createWorld(level([FLOOR]));
    const victim = alive(world, 1, 160, FLOOR_Y, 1);
    alive(world, 0, 162, FLOOR_Y - 60);
    const events = run(world, 30);
    assert.equal(victim.state, 'vanishing');
    assert.deepEqual(
      events.find((e) => e.type === 'roundOver'),
      { type: 'roundOver', winner: 0 },
    );
    assert.equal(world.round.phase, 'ending');
    run(world, RULES.outHitTicks + RULES.vanishTicks);
    assert.equal(victim.state, 'ghost');
    run(world, RULES.roundEndTicks);
    assert.equal(world.round.phase, 'over');
    assert.equal(world.round.winner, 0);
  });

  test('when the last players die in the same update, the round is a draw', () => {
    const world = createWorld(level([EMPTY]));
    alive(world, 0, 100, 300, 1);
    alive(world, 1, 400, 300, 1);
    const events = run(world, 60);
    assert.deepEqual(
      events.find((e) => e.type === 'roundOver'),
      { type: 'roundOver', winner: null },
    );
  });

  test('a single player can practise: no round end', () => {
    const world = createWorld(level([EMPTY]));
    alive(world, 0, 100, 300, 1);
    run(world, 120);
    assert.equal(world.round.phase, 'playing');
  });

  test('kills in a row without dying count as the best streak', () => {
    const world = createWorld(level([FLOOR]), { random: () => 0 });
    const hunter = alive(world, 0, 0, 0);
    const prey = alive(world, 1, 300, FLOOR_Y);
    for (let k = 0; k < 3; k++) {
      prey.state = 'alive';
      prey.invulnerable = 0;
      Object.assign(prey.body, { x: 300, y: FLOOR_Y, prevX: 300, prevY: FLOOR_Y, vy: 0 });
      Object.assign(hunter.body, { x: 302, y: FLOOR_Y - 60, prevX: 302, prevY: FLOOR_Y - 60, vy: 0 });
      run(world, 30);
    }
    assert.equal(hunter.kills, 3);
    assert.equal(hunter.bestStreak, 3);
    assert.equal(prey.deaths, 3);
  });
});

describe('Spawn points', () => {
  test('a respawn goes to the spawn point farthest from the living opponents', () => {
    const meadow = parseLevel(JSON.parse(readFileSync(new URL('../../assets/levels/level1.json', import.meta.url), 'utf8')) as LevelData);
    const world = createWorld(meadow, { random: () => 0 });
    const opponent = alive(world, 0, 0, 0);
    const near = meadow.spawns[0]!; // put the opponent on the first spawn point
    Object.assign(opponent.body, spawnBody(near.col, near.row));
    const chosen = pickSpawn(world, 1);
    assert.notDeepEqual(chosen, near);
    const dist = (s: { col: number; row: number }) => {
      const dx = Math.min(Math.abs(s.col - near.col), 20 - Math.abs(s.col - near.col));
      const dy = Math.min(Math.abs(s.row - near.row), 15 - Math.abs(s.row - near.row));
      return Math.hypot(dx, dy);
    };
    const best = Math.max(...meadow.spawns.map(dist));
    assert.ok(dist(chosen) >= best - 0.5, `chose ${JSON.stringify(chosen)}`);
  });
});
