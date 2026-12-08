// Hazards and moving level parts (DESIGN.md 3.2, 4, 7.1): spikes, saws, trampolines, falling platforms.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { Bots } from '../shared/bots.js';
import { RULES, addPlayer, createWorld, stepWorld, type GameEvent, type Player, type World } from '../shared/game.js';
import { HAZARDS, sawAt } from '../shared/hazards.js';
import { ITEMS } from '../shared/items.js';
import { TILE, Tile, parseLevel, tileAt, type Level } from '../shared/level.js';
import { PHYSICS, TRAMPOLINE_TOP, type Input } from '../shared/physics.js';
import { Button } from '../shared/protocol.js';

const EMPTY = '.....................';
const FLOOR = '#####################';

function level(rows: string[], saws: { path: [number, number][]; speed: number }[] = []): Level {
  const map = [...Array.from({ length: 15 - rows.length }, () => EMPTY), ...rows];
  if (!map.some((r) => r.includes('S'))) map[0] = 'S' + EMPTY.slice(1);
  return parseLevel({ name: 'test', background: 'Blue', terrain: 'grass', platforms: 'wood', music: 'level1', wrapX: true, wrapY: false, map, saws });
}

const IDLE: Input = { held: 0, jumpPressed: false };

/** A player standing (or placed) with its hitbox's top-left corner at x, y. */
function alive(world: World, slot: number, x: number, y: number): Player {
  const p = addPlayer(world, slot);
  p.state = 'alive';
  p.invulnerable = 0;
  Object.assign(p.body, { x, y, prevX: x, prevY: y, vx: 0, vy: 0, onGround: false });
  return p;
}

function run(world: World, n: number, input: (i: number) => Input = () => IDLE): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < n; i++) {
    stepWorld(world, [input(i), IDLE, IDLE, IDLE]);
    events.push(...world.events);
  }
  return events;
}

const deaths = (events: GameEvent[]) => events.filter((e) => e.type === 'death');

describe('spikes', () => {
  // Spikes on the floor of row 13 from column 5 on; floor below.
  const pit = level(['.....^^^^^^^^^^......', FLOOR]);
  const standY = 14 * TILE - PHYSICS.height;

  test('falling into spikes kills, with no killer', () => {
    const world = createWorld(pit);
    const p = alive(world, 0, 8 * TILE, 10 * TILE);
    const [death] = deaths(run(world, 40));
    assert.deepEqual(death, { type: 'death', slot: 0, killer: null, cause: 'hazard', final: false });
    assert.equal(p.lives, RULES.lives - 1);
    assert.equal(p.kills, 0);
  });

  test('only the spike points kill: walking up to their edge is safe', () => {
    const world = createWorld(pit);
    // Standing on the floor next to the spikes, right up to the tile's edge.
    alive(world, 0, 5 * TILE - PHYSICS.width, standY);
    assert.equal(deaths(run(world, 30)).length, 0);
    const p = world.players[0]!;
    // One step in: dead.
    assert.equal(deaths(run(world, 10, () => ({ held: Button.Right, jumpPressed: false }))).length, 1);
    assert.equal(p.state, 'dead');
  });

  test('invincibility and spawn protection make players immune; a shield takes one hit and bounces them up', () => {
    for (const protect of ['star', 'invulnerable'] as const) {
      const world = createWorld(pit);
      const p = alive(world, 0, 8 * TILE, standY);
      p[protect] = 100;
      assert.equal(deaths(run(world, 60)).length, 0, protect);
    }
    const world = createWorld(pit);
    const p = alive(world, 0, 8 * TILE, standY);
    p.shield = ITEMS.shieldTicks;
    const events = run(world, 2);
    assert.ok(events.some((e) => e.type === 'shieldBreak'));
    assert.equal(p.shield, 0);
    assert.ok(p.body.vy < -PHYSICS.jumpSpeed + 1, 'bounced up out of the spikes');
    assert.equal(deaths(events).length, 0);
  });
});

describe('saws', () => {
  // A saw going back and forth on row 12 between columns 4 and 15, a floor at row 13.
  const sawLevel = level(['....*................', FLOOR, FLOOR], [{ path: [[4, 12], [15, 12]], speed: 2 }]);
  const standY = 13 * TILE - PHYSICS.height;

  test('a saw follows its route as a loop: there and back', () => {
    const saw = sawLevel.saws[0]!;
    assert.deepEqual(sawAt(saw, 0), { x: 4 * TILE + 16, y: 12 * TILE + 16 });
    assert.deepEqual(sawAt(saw, (11 * TILE) / 2), { x: 15 * TILE + 16, y: 12 * TILE + 16 });
    assert.deepEqual(sawAt(saw, 11 * TILE), { x: 4 * TILE + 16, y: 12 * TILE + 16 });
  });

  test('kills a player standing in its way; jumping over it is safe', () => {
    const world = createWorld(sawLevel);
    alive(world, 0, 10 * TILE, standY);
    const [death] = deaths(run(world, 120));
    assert.equal(death?.type === 'death' && death.cause, 'hazard');

    // The saw reaches column 10 after (10 - 4) * 32 / 2 = 96 updates; a full jump at the right time clears it.
    const jumper = createWorld(sawLevel);
    alive(jumper, 0, 10 * TILE + 6, standY);
    const jumpAt = 96 - 26;
    const events = run(jumper, 200, (i) => ({ held: i >= jumpAt && i < jumpAt + 30 ? Button.Jump : 0, jumpPressed: i === jumpAt }));
    assert.equal(deaths(events).length, 0);
  });

  test('saws stand still during the countdown', () => {
    const world = createWorld(sawLevel, { countdown: RULES.countdownTicks });
    run(world, RULES.countdownTicks - 1);
    assert.equal(world.sawTicks, 0);
    run(world, 10);
    assert.ok(world.sawTicks > 0);
  });
});

describe('trampolines', () => {
  const tramp = level(['.........T...........', FLOOR]);

  test('landing on one launches the player about 7 tiles high, with a trampoline event', () => {
    const world = createWorld(tramp);
    const p = alive(world, 0, 9 * TILE + 6, 9 * TILE);
    const events: GameEvent[] = [];
    let launchY = NaN;
    let top = Infinity;
    for (let i = 0; i < 120; i++) {
      events.push(...run(world, 1));
      if (Number.isNaN(launchY) && world.events.some((e) => e.type === 'trampoline')) launchY = p.body.y;
      if (!Number.isNaN(launchY)) top = Math.min(top, p.body.y);
    }
    assert.deepEqual(
      events.find((e) => e.type === 'trampoline'),
      { type: 'trampoline', slot: 0, col: 9, row: 13 },
    );
    assert.equal(launchY + PHYSICS.height, 13 * TILE + TRAMPOLINE_TOP, 'bounces off the pad, inside the tile');
    const rise = (launchY - top) / TILE;
    assert.ok(rise > 6.5 && rise < 7.5, `rose ${rise.toFixed(2)} tiles`);
    assert.equal(p.state, 'alive');
  });
});

describe('falling platforms', () => {
  const platforms = level(['.......FFF...........', EMPTY, EMPTY, FLOOR]);
  const onTop = 11 * TILE - PHYSICS.height;

  test('drops 0.5 s after being stood on, and comes back 4 s later', () => {
    const world = createWorld(platforms);
    const p = alive(world, 0, 8 * TILE + 6, onTop);
    let events = run(world, 2);
    assert.ok(p.body.onGround, 'stands on it');
    events = run(world, HAZARDS.fallDelay);
    const falls = events.filter((e) => e.type === 'platformFalls');
    assert.deepEqual(falls, [{ type: 'platformFalls', col: 8, row: 11 }], 'only the tile stood on drops');
    assert.equal(tileAt(world.level, 8, 11), Tile.Empty);
    assert.equal(tileAt(world.level, 7, 11), Tile.Falling);
    run(world, 30);
    assert.ok(p.body.y > onTop + TILE, 'the player falls with it');

    events = run(world, HAZARDS.fallReturn);
    assert.ok(events.some((e) => e.type === 'platformBack' && e.col === 8));
    assert.equal(tileAt(world.level, 8, 11), Tile.Falling);
    assert.equal(tileAt(platforms, 8, 11), Tile.Falling, 'the level itself is not changed');
  });

  test('can be jumped through from below, like a one-way platform', () => {
    const world = createWorld(platforms);
    const p = alive(world, 0, 8 * TILE + 6, 14 * TILE - PHYSICS.height);
    run(world, 2);
    run(world, 60, (i) => ({ held: i < 30 ? Button.Jump : 0, jumpPressed: i === 0 }));
    assert.equal(p.body.y, onTop, 'landed on top');
  });
});

describe('bots and hazards', () => {
  test('bots rarely die on spikes or saws in Spike Pit and Sawmill', () => {
    for (const n of [4, 5]) {
      const data = JSON.parse(readLevel(n));
      const lvl = parseLevel(data);
      for (const difficulty of ['easy', 'normal', 'hard', 'expert'] as const) {
        let hazardDeaths = 0;
        let allDeaths = 0;
        // A few rounds: in one round, a single unlucky death is already a lot.
        for (const round of [0, 1]) {
          let seed = 7 * n + 1000 * round;
          const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
          const world = createWorld(lvl, { random });
          for (const slot of [0, 1, 2, 3]) addPlayer(world, slot);
          const bots = new Bots(lvl, [0, 1, 2, 3], difficulty, random);
          for (let t = 0; t < 180 * 60 && world.round.phase !== 'over'; t++) {
            const inputs: Input[] = [IDLE, IDLE, IDLE, IDLE];
            bots.update(world, inputs);
            stepWorld(world, inputs);
            hazardDeaths += world.events.filter((e) => e.type === 'death' && e.cause === 'hazard').length;
            allDeaths += world.events.filter((e) => e.type === 'death').length;
          }
          assert.equal(world.round.phase, 'over', `${data.name}, ${difficulty}: the round ends`);
        }
        // Being pushed or bounced onto a hazard happens, and the lower difficulties make mistakes;
        // walking into one shouldn't be common.
        assert.ok(hazardDeaths <= allDeaths * 0.1, `${data.name}, ${difficulty}: ${hazardDeaths} of ${allDeaths} deaths on hazards`);
      }
    }
  });
});

function readLevel(n: number): string {
  return readFileSync(`assets/levels/level${n}.json`, 'utf8');
}
