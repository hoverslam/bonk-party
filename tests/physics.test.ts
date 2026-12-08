// Movement and collision tests (DESIGN.md 4) and level loading (7.1).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { addPlayer, createWorld, stepWorld } from '../shared/game.js';
import { ARENA_H, ARENA_W, TILE, parseLevel, type Level, type LevelData } from '../shared/level.js';
import { MIN_JUMP_HEIGHT, PHYSICS, spawnBody, stepBody, type Body } from '../shared/physics.js';
import { Button } from '../shared/protocol.js';

const EMPTY = '.....................';
const FLOOR = '#####################';

/** A test level: the given rows at the bottom, empty rows above. */
function level(rows: string[], wrap = { x: false, y: false }): Level {
  const map = [...Array.from({ length: 15 - rows.length }, () => EMPTY), ...rows];
  if (!map.some((r) => r.includes('S'))) map[0] = 'S' + EMPTY.slice(1);
  return parseLevel({ name: 'test', background: 'Blue', terrain: 'grass', platforms: 'wood', music: 'level1', wrapX: wrap.x, wrapY: wrap.y, map });
}

function loadLevelFile(n: number): Level {
  const url = new URL(`../../assets/levels/level${n}.json`, import.meta.url);
  return parseLevel(JSON.parse(readFileSync(url, 'utf8')) as LevelData);
}

/** Runs n updates with the same buttons held; jump counts as pressed on the first update if held. */
function run(lvl: Level, b: Body, held: number, n: number): void {
  for (let i = 0; i < n; i++) stepBody(lvl, b, { held, jumpPressed: i === 0 && (held & Button.Jump) !== 0 });
}

/** A body standing on the floor row (row 14) at the given column. */
function standing(lvl: Level, col: number): Body {
  const b = spawnBody(col, 13);
  run(lvl, b, 0, 2);
  assert.ok(b.onGround, 'should stand on the floor');
  return b;
}

/** Highest rise (in px) of a jump, holding Jump for holdUpdates updates. */
function jumpHeight(holdUpdates: number): number {
  const lvl = level([FLOOR]);
  const b = standing(lvl, 5);
  const startY = b.y;
  let minY = b.y;
  for (let i = 0; i < 120; i++) {
    const held = i < holdUpdates ? Button.Jump : 0;
    stepBody(lvl, b, { held, jumpPressed: i === 0 });
    minY = Math.min(minY, b.y);
    if (i > 2 && b.onGround) break;
  }
  return startY - minY;
}

describe('Level files', () => {
  test('Meadow loads with its spawn points and wrapping', () => {
    const meadow = loadLevelFile(1);
    assert.equal(meadow.data.name, 'Meadow');
    assert.equal(meadow.spawns.length, 5);
    assert.ok(meadow.wrapX && meadow.wrapY);
  });

  test('wrong sizes and unknown characters are refused with a clear message', () => {
    const base = { name: 'bad', background: 'Blue', terrain: 'grass', platforms: 'wood', music: 'level1', wrapX: true, wrapY: true };
    assert.throws(() => parseLevel({ ...base, map: [EMPTY] }), /1 rows, needs 15/);
    assert.throws(() => parseLevel({ ...base, map: Array.from({ length: 15 }, () => 'S...') }), /row 0 has 4 characters/);
    assert.throws(() => parseLevel({ ...base, map: Array.from({ length: 15 }, () => 'S' + EMPTY.slice(2) + 'x') }), /unknown character "x"/);
  });
});

describe('Jumping', () => {
  test(`a full jump rises at least ${MIN_JUMP_HEIGHT} px (the level rules depend on it)`, () => {
    const h = jumpHeight(999);
    assert.ok(h >= MIN_JUMP_HEIGHT, `full jump rises only ${h.toFixed(1)} px with the current PHYSICS values`);
    assert.ok(h < 4 * TILE, `full jump rises ${h.toFixed(1)} px, more than 4 tiles`);
  });

  test('tapping Jump gives a short hop', () => {
    const hop = jumpHeight(1);
    assert.ok(hop < jumpHeight(999) / 2, `short hop rises ${hop.toFixed(1)} px`);
    assert.ok(hop > 20);
  });

  test('holding Jump does not jump again on landing; a new press does', () => {
    const lvl = level([FLOOR]);
    const b = standing(lvl, 5);
    run(lvl, b, Button.Jump, 80);
    assert.ok(b.onGround);
    stepBody(lvl, b, { held: Button.Jump, jumpPressed: false });
    assert.ok(b.vy >= 0, 'still standing');
    stepBody(lvl, b, { held: Button.Jump, jumpPressed: true });
    assert.ok(b.vy < 0, 'jumped');
  });

  test('a Jump press shortly before landing still jumps (buffer)', () => {
    const lvl = level([FLOOR]);
    const b = spawnBody(5, 11); // two tiles above the floor
    run(lvl, b, 0, 1);
    let i = 0;
    while (b.y + PHYSICS.height < 14 * TILE - 12 && i++ < 100) run(lvl, b, 0, 1);
    stepBody(lvl, b, { held: Button.Jump, jumpPressed: true }); // press in the air, just before landing
    for (let k = 0; k < PHYSICS.jumpBufferUpdates && b.vy >= 0; k++) stepBody(lvl, b, { held: Button.Jump, jumpPressed: false });
    assert.ok(b.vy < 0, 'jumped after landing');
  });

  test('the head bumps on solid ground above', () => {
    const lvl = level(['....######...........', EMPTY, EMPTY, FLOOR]);
    const b = standing(lvl, 6);
    run(lvl, b, Button.Jump, 10);
    assert.ok(b.y >= 12 * TILE, 'stopped below the ceiling');
  });
});

describe('Running', () => {
  test('holding a direction reaches walk speed, letting go stops', () => {
    const lvl = level([FLOOR], { x: true, y: false });
    const b = standing(lvl, 2);
    run(lvl, b, Button.Right, 30);
    assert.equal(b.vx, PHYSICS.walkSpeed);
    assert.equal(b.pose, 'run');
    run(lvl, b, 0, 30);
    assert.equal(b.vx, 0);
    assert.equal(b.pose, 'idle');
  });

  test('walls stop the player', () => {
    const lvl = level(['..........#..........', FLOOR]);
    const b = spawnBody(7, 12);
    run(lvl, b, 0, 3);
    run(lvl, b, Button.Right, 60);
    assert.equal(b.x + PHYSICS.width, 10 * TILE);
    assert.equal(b.vx, 0);
  });

  test('without wrapping, the screen edges are walls', () => {
    const lvl = level([FLOOR]);
    const b = standing(lvl, 1);
    run(lvl, b, Button.Left, 60);
    assert.equal(b.x, 0);
  });

  test('with wrapping, leaving one side comes back on the other', () => {
    const lvl = level([FLOOR], { x: true, y: false });
    const b = standing(lvl, 18);
    run(lvl, b, Button.Right, 40);
    assert.ok(b.x >= 0 && b.x < 5 * TILE, `x = ${b.x}`);
  });
});

describe('One-way platforms', () => {
  const lvl = level(['......====...........', EMPTY, EMPTY, FLOOR]);

  test('can be jumped through from below and landed on', () => {
    const b = standing(lvl, 7);
    run(lvl, b, Button.Jump, 60);
    assert.ok(b.onGround);
    assert.equal(b.y + PHYSICS.height, 11 * TILE, 'standing on the platform');
  });

  test('Down + Jump drops through', () => {
    const b = standing(lvl, 7);
    run(lvl, b, Button.Jump, 60);
    run(lvl, b, Button.Down | Button.Jump, 1);
    run(lvl, b, 0, 60);
    assert.equal(b.y + PHYSICS.height, 14 * TILE, 'back on the floor');
  });

  test('Down + Jump on solid ground is a normal jump', () => {
    const b = standing(lvl, 2);
    run(lvl, b, Button.Down | Button.Jump, 1);
    assert.ok(b.vy < 0);
  });
});

describe('World', () => {
  test('in Meadow, falling into the floor gap comes back in from the top', () => {
    const world = createWorld(loadLevelFile(1), { random: () => 0 });
    const p = addPlayer(world, 0);
    Object.assign(p.body, spawnBody(9, 12)); // above the gap in the middle of the floor
    let wrapped = false;
    for (let i = 0; i < 120 && !wrapped; i++) {
      const before = p.body.y;
      stepWorld(world, [{ held: 0, jumpPressed: false }]);
      wrapped = p.body.y < before - ARENA_H / 2;
    }
    assert.ok(wrapped, 'came back in at the top');
  });

  test('players start at different spawn points', () => {
    const world = createWorld(loadLevelFile(1), { random: () => 0.5 });
    const spots = [0, 1, 2, 3].map((slot) => {
      const b = addPlayer(world, slot).body;
      return `${b.x},${b.y}`;
    });
    assert.equal(new Set(spots).size, 4, spots.join(' | '));
  });

  test('the arena is 672 x 480', () => {
    assert.deepEqual([ARENA_W, ARENA_H], [672, 480]);
  });
});
