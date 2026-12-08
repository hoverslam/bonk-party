// Level files and level checks (DESIGN.md 4, 7, 15): every level loads, has at least 4 spawn points,
// every place to stand can be reached from every spawn point, and every item box can be hit from below.
// The routes are found with the real physics (the bots' navigation map), so a physics change that
// breaks a route fails here.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { navMap, nodeOf, travelTime } from '../shared/bots.js';
import { findBoxes } from '../shared/items.js';
import { COLS, ROWS, parseLevel, type Level, type LevelData } from '../shared/level.js';
import { spawnBody } from '../shared/physics.js';

const NAMES = ['Meadow', 'Twin Towers', 'Sky Islands', 'Spike Pit', 'Sawmill', 'Cage', 'Bounce House', 'Crumble Bridge', 'Grinder', 'Ziggurat'];

function levelData(n: number): LevelData {
  return JSON.parse(readFileSync(`assets/levels/level${n}.json`, 'utf8')) as LevelData;
}

function loadLevel(n: number): Level {
  return parseLevel(levelData(n));
}

describe('levels', () => {
  NAMES.forEach((name, i) => {
    const n = i + 1;
    describe(`level ${n}: ${name}`, () => {
      const level = loadLevel(n);

      test('loads: 21 x 15, at least 4 spawn points, its music track', () => {
        assert.equal(level.data.name, name);
        assert.equal(level.tiles.length, COLS * ROWS);
        assert.ok(level.spawns.length >= 4, `${level.spawns.length} spawn points`);
        assert.equal(level.data.music, `level${n}`);
      });

      test('every place to stand can be reached from every spawn point', () => {
        const map = navMap(level);
        for (const s of level.spawns) {
          const from = nodeOf(map, spawnBody(s.col, s.row));
          assert.ok(from >= 0, `spawn point at column ${s.col}, row ${s.row} is not on a surface`);
          const unreachable = map.nodes.filter((_, to) => !Number.isFinite(travelTime(map, from, to)));
          assert.deepEqual(
            unreachable.map((p) => `column ${p.col}, row ${p.row}`),
            [],
            `can't be reached from the spawn point at column ${s.col}, row ${s.row}`,
          );
        }
      });

      test('every item box can be hit from below', () => {
        const map = navMap(level);
        for (const box of findBoxes(level)) {
          const from = map.boxFrom.get(`${box.col},${box.row}`) ?? [];
          assert.ok(from.length > 0, `the box at column ${box.col}, row ${box.row} can't be hit`);
        }
      });
    });
  });

  test('saws: each starts at a * of the map, and every * has a saw', () => {
    const sawmill = loadLevel(5);
    assert.equal(sawmill.saws.length, 2);
    assert.deepEqual(sawmill.saws[0]!.points[0], { x: 10 * 32 + 16, y: 6 * 32 + 16 });

    const data = levelData(5);
    assert.throws(() => parseLevel({ ...data, saws: data.saws!.slice(1) }), /the \* at \[10,6\] has no saw/);
    assert.throws(() => parseLevel({ ...data, saws: [...data.saws!, { path: [[2, 2], [3, 2]], speed: 1 }] }), /saw 3 starts at \[2,2\], where the map has no \*/);
    assert.throws(() => parseLevel({ ...data, saws: [{ path: [[10, 6]], speed: 1 }, data.saws![1]!] }), /saw 1 needs a path of at least 2 points/);
    assert.throws(() => parseLevel({ ...data, saws: [{ path: [[10, 6], [10, 20]], speed: 1 }, data.saws![1]!] }), /\[10,20\] is not a tile/);
  });
});
