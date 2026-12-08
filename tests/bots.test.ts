// CPU players (DESIGN.md 6): the navigation map, and bots playing by the same rules as everyone.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { Bots, navMap, nodeOf, travelTime, type Difficulty } from '../shared/bots.js';
import { addPlayer, createWorld, stepWorld, type Player, type World } from '../shared/game.js';
import { TILE, Tile, parseLevel, tileAt, type Level, type LevelData } from '../shared/level.js';
import { PHYSICS, spawnBody, type Body, type Input } from '../shared/physics.js';

const meadow = parseLevel(JSON.parse(readFileSync('assets/levels/level1.json', 'utf8')) as LevelData);

/** A small repeatable random number generator, so every run plays the same way. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

function alive(world: World, slot: number, x: number, y: number): Player {
  const p = addPlayer(world, slot);
  p.state = 'alive';
  p.invulnerable = 0;
  Object.assign(p.body, { x, y, prevX: x, prevY: y, vx: 0, vy: 0 });
  return p;
}

/** Runs a round until it is over or the time runs out; inputs of non-bot slots stay idle. */
function run(world: World, teams: Bots[], seconds: number, each?: () => void): number {
  const inputs: Input[] = [];
  let ticks = 0;
  while (world.round.phase !== 'over' && ticks < seconds * 60) {
    for (let slot = 0; slot < 4; slot++) inputs[slot] = { held: 0, jumpPressed: false };
    for (const team of teams) team.update(world, inputs);
    stepWorld(world, inputs);
    each?.();
    ticks++;
  }
  return ticks;
}

describe('navigation map', () => {
  test('Meadow: every place to stand can be reached from every other', () => {
    const map = navMap(meadow);
    assert.ok(map.nodes.length > 20);
    for (let a = 0; a < map.nodes.length; a++) {
      for (let b = 0; b < map.nodes.length; b++) assert.ok(Number.isFinite(travelTime(map, a, b)), `node ${a} -> ${b}`);
    }
    for (const s of meadow.spawns) assert.notEqual(nodeOf(map, spawnBody(s.col, s.row)), -1, `spawn ${s.col},${s.row}`);
  });

  test('platforms 3 rows up are reached by jumping, and dropping through is faster than going round', () => {
    const level = parseLevel({
      name: 'steps',
      background: 'Blue',
      terrain: 'grass',
      platforms: 'wood',
      music: 'level1',
      wrapX: false,
      wrapY: false,
      map: [
        ...Array.from({ length: 10 }, () => '.....................'),
        '........====.........',
        '.....................',
        'S....................',
        '#####################',
        '#####################',
      ],
    });
    const map = navMap(level);
    const floor = nodeOf(map, spawnBody(9, 12));
    const platform = nodeOf(map, spawnBody(9, 9));
    assert.ok(floor >= 0 && platform >= 0);
    assert.ok(travelTime(map, floor, platform) < 60, 'one jump up');
    assert.ok(travelTime(map, platform, floor) < 40, 'one drop down');
  });

  test('nobody can stand on spikes', () => {
    const level = parseLevel({
      name: 'spikes',
      background: 'Blue',
      terrain: 'grass',
      platforms: 'wood',
      music: 'level1',
      wrapX: true,
      wrapY: false,
      map: [...Array.from({ length: 12 }, () => '.....................'), 'S.......^^^^.........', '########^^^^#########', '#####################'],
    });
    const map = navMap(level);
    for (const n of map.nodes) assert.notEqual(tileAt(level, n.col, n.row), Tile.Spikes);
    assert.equal(nodeOf(map, spawnBody(9, 12)), -1);
  });
});

describe('bots', () => {
  test('a bot hunts down a player who stands still', () => {
    const world = createWorld(meadow, { random: seeded(1) });
    alive(world, 0, 1 * TILE + 6, 12 * TILE + 6); // bottom left
    alive(world, 1, 17 * TILE + 6, 6 * TILE + 6); // up on the right
    let killed = -1;
    const ticks = run(world, [new Bots(meadow, [1], 'normal', seeded(2))], 30, () => {
      if (killed < 0 && world.events.some((e) => e.type === 'stomp' && e.killer === 1)) killed = world.tick;
    });
    assert.ok(killed > 0, `no stomp in ${ticks} updates`);
    assert.ok(killed < 15 * 60, `took ${killed} updates`);
  });

  test('a bot gets out of the way of a player falling onto it', () => {
    for (const difficulty of ['normal', 'hard'] as const) {
      const world = createWorld(meadow, { random: seeded(3) });
      const bot = alive(world, 0, 2 * TILE + 6, 12 * TILE + 6);
      alive(world, 1, 2 * TILE + 6, 8 * TILE + 6); // 4 tiles straight above, about to fall
      const bots = new Bots(meadow, [0], difficulty, seeded(4));
      run(world, [bots], 1.5);
      assert.equal(bot.deaths, 0, `${difficulty} bot was stomped`);
    }
  });

  test('bots never step onto spikes by themselves', () => {
    const level = parseLevel({
      name: 'spike pit',
      background: 'Blue',
      terrain: 'grass',
      platforms: 'wood',
      music: 'level1',
      wrapX: true,
      wrapY: false,
      map: [
        ...Array.from({ length: 6 }, () => '.....................'),
        '.....................',
        '.S.....======.....S..',
        '=====..........=====.',
        '.....................',
        '.....................',
        '.....................',
        '##.......S.......####',
        '##^^^^^^^#^^^^^^^####',
        '#####################',
      ],
    });
    const world = createWorld(level, { random: seeded(5) });
    for (let slot = 0; slot < 4; slot++) addPlayer(world, slot);
    let touched = 0;
    // Players push each other apart side by side and trade speeds: being pushed off a ledge isn't
    // the bot's own step, so touches soon after brushing against someone don't count.
    const lastContact = [-Infinity, -Infinity, -Infinity, -Infinity];
    // Expert makes no mistakes; the lower difficulties sometimes misjudge a jump (hazards.test.ts).
    run(world, [new Bots(level, [0, 1, 2, 3], 'expert', seeded(6))], 60, () => {
      for (const p of world.players) {
        if (p?.state !== 'alive') continue;
        const near = world.players.some(
          (o) => o && o !== p && o.state === 'alive' && Math.abs(o.body.x - p.body.x) <= PHYSICS.width + 1 && Math.abs(o.body.y - p.body.y) < PHYSICS.height,
        );
        if (near) lastContact[p.slot] = world.tick;
        if (onSpikes(level, p.body) && world.tick - lastContact[p.slot]! > 60) touched++;
      }
    });
    assert.equal(touched, 0);
  });

  test('4 bots play a round of Meadow to the end, on every difficulty', () => {
    for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
      for (const seed of [1, 2]) {
        const world = createWorld(meadow, { random: seeded(seed) });
        for (let slot = 0; slot < 4; slot++) addPlayer(world, slot);
        const ticks = run(world, [new Bots(meadow, [0, 1, 2, 3], difficulty, seeded(seed + 10))], 300);
        assert.equal(world.round.phase, 'over', `${difficulty} (seed ${seed}): no winner after ${ticks / 60} s`);
      }
    }
  });

  test('a Hard bot beats Easy bots most of the time', () => {
    const random = seeded(7);
    let wins = 0;
    const rounds = 10;
    for (let i = 0; i < rounds; i++) {
      const world = createWorld(meadow, { random });
      for (let slot = 0; slot < 4; slot++) addPlayer(world, slot);
      run(world, [new Bots(meadow, [0], 'hard', random), new Bots(meadow, [1, 2, 3], 'easy', random)], 300);
      if (world.round.winner === 0) wins++;
    }
    assert.ok(wins >= 6, `Hard won ${wins} of ${rounds}`);
  });

  test('each difficulty is a step up from the one below', () => {
    const levels: Difficulty[] = ['easy', 'normal', 'hard', 'expert'];
    for (let d = 0; d + 1 < levels.length; d++) {
      const [weak, strong] = [levels[d]!, levels[d + 1]!];
      let weakKos = 0;
      let strongKos = 0;
      for (let r = 0; r < 6; r++) {
        const random = seeded(100 * d + r + 1);
        const world = createWorld(meadow, { random });
        const [w, s] = r % 2 ? [0, 1] : [1, 0];
        addPlayer(world, w);
        addPlayer(world, s);
        run(world, [new Bots(meadow, [w], weak, random), new Bots(meadow, [s], strong, random)], 300);
        weakKos += world.players[w]!.kills;
        strongKos += world.players[s]!.kills;
      }
      // scripts/bot-ladder.mjs measures this on every level; here it is just checked to hold.
      assert.ok(strongKos > weakKos * 1.2, `${strong} ${strongKos} knockouts against ${weak} ${weakKos}`);
    }
  });
});

function onSpikes(level: Level, b: Body): boolean {
  for (const x of [b.x, b.x + PHYSICS.width - 1]) {
    for (const y of [b.y, b.y + PHYSICS.height - 1]) if (tileAt(level, Math.floor(x / TILE), Math.floor(y / TILE)) === Tile.Spikes) return true;
  }
  return false;
}
