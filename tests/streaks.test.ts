// Kill streaks and announcer events (DESIGN.md 8.1), and the round-start countdown (3.1).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { RULES, addPlayer, createWorld, stepWorld, type GameEvent, type World } from '../shared/game.js';
import { parseLevel, type LevelData } from '../shared/level.js';
import { Button } from '../shared/protocol.js';
import { DEFAULT_STREAKS, Streaks, priority, type AnnouncerEvent, type StreakConfig } from '../shared/streaks.js';

const SECOND = 60;

/** Feeds hand-made events to a Streaks tracker, as if they happened at the given update. */
class Feed {
  readonly streaks: Streaks;
  constructor(config?: StreakConfig) {
    this.streaks = new Streaks(config);
  }
  at(tick: number, ...events: GameEvent[]): AnnouncerEvent[] {
    return this.streaks.update({ tick, events } as unknown as World).map((a) => a.event);
  }
}

const kill = (killer: number | null, victim: number): GameEvent => ({ type: 'death', slot: victim, killer, cause: killer === null ? 'fall' : 'stomp', final: false });

describe('streaks', () => {
  test('streaks.json holds the same thresholds as the built-in ones', () => {
    assert.deepEqual(JSON.parse(readFileSync('assets/announcer/streaks.json', 'utf8')), DEFAULT_STREAKS);
  });

  test('first blood: only the first kill of the round', () => {
    const f = new Feed();
    assert.deepEqual(f.at(100, kill(0, 1)), ['first_blood']);
    assert.deepEqual(f.at(1000, kill(1, 0)), []);
  });

  test('multi-kills: kills within 4 seconds of the previous one', () => {
    const f = new Feed();
    f.at(100, kill(0, 1));
    assert.deepEqual(f.at(100 + 4 * SECOND, kill(0, 2)), ['double_kill']);
    assert.deepEqual(f.at(100 + 7 * SECOND, kill(0, 3)), ['multi_kill']);
    assert.deepEqual(f.at(100 + 8 * SECOND, kill(0, 1)), ['ultra_kill']);
    assert.deepEqual(f.at(100 + 9 * SECOND, kill(0, 2)), ['monster_kill']);
    assert.deepEqual(f.at(100 + 10 * SECOND, kill(0, 3)), ['monster_kill'], '5 or more');
    // More than 4 seconds later the count starts again (and it's the 7th kill without dying).
    assert.deepEqual(f.at(100 + 15 * SECOND, kill(0, 1)), ['dominating']);
  });

  test('sprees: kills without dying, announced at 3, 5, 7, 9 and 11 or more', () => {
    const f = new Feed();
    const said: AnnouncerEvent[][] = [];
    for (let k = 1; k <= 12; k++) said.push(f.at(k * 10 * SECOND, kill(0, 1 + (k % 3)))); // too slow for multi-kills
    assert.deepEqual(said, [['first_blood'], [], ['killing_spree'], [], ['rampage'], [], ['dominating'], [], ['unstoppable'], [], ['godlike'], ['godlike']]);
  });

  test('a multi-kill wins over a spree, a spree over first blood', () => {
    const f = new Feed();
    f.at(10, kill(0, 1));
    f.at(1000, kill(0, 2));
    assert.deepEqual(f.at(1010, kill(0, 3)), ['double_kill'], 'the 3rd kill is a spree too, but the multi-kill wins');
    assert.ok(priority('double_kill') > priority('killing_spree'));
    assert.ok(priority('killing_spree') > priority('first_blood'));
  });

  test('dying ends a spree quietly: the count starts again', () => {
    const f = new Feed();
    for (let k = 1; k <= 3; k++) f.at(k * 10 * SECOND, kill(0, 1));
    assert.deepEqual(f.at(4000, kill(2, 0)), [], 'nothing is announced for the end of a spree');
    for (let k = 1; k <= 2; k++) f.at(5000 + k * 10 * SECOND, kill(0, 1));
    assert.deepEqual(f.at(5000 + 30 * SECOND, kill(0, 1)), ['killing_spree'], 'a new spree of 3');
  });

  test('countdown, go and the round winner; a draw has no winner line', () => {
    const f = new Feed();
    const events = [3, 2, 1, 0].map((n) => ({ type: 'countdown', n }) as GameEvent);
    assert.deepEqual(f.at(1, ...events), ['countdown_3', 'countdown_2', 'countdown_1', 'go']);
    assert.deepEqual(f.at(2, { type: 'roundOver', winner: 2 }), ['round_win']);
    assert.deepEqual(f.at(3, { type: 'roundOver', winner: null }), []);
  });
});

describe('countdown', () => {
  const meadow = parseLevel(JSON.parse(readFileSync('assets/levels/level1.json', 'utf8')) as LevelData);

  test('3, 2, 1 a second apart, then Go; nobody moves before Go', () => {
    const world = createWorld(meadow, { countdown: RULES.countdownTicks, random: () => 0 });
    const p = addPlayer(world, 0);
    const counted: [number, number][] = [];
    let x = NaN;
    let jumped = false;
    for (let t = 1; t <= RULES.countdownTicks + 30; t++) {
      stepWorld(world, [{ held: Button.Right | Button.Jump, jumpPressed: true }]);
      for (const e of world.events) {
        if (e.type === 'countdown') counted.push([e.n, world.tick]);
        if (e.type === 'jump') jumped = true;
      }
      if (t === 30) x = p.body.x;
      if (t === RULES.countdownTicks - 1) {
        assert.equal(world.round.phase, 'countdown');
        assert.equal(p.state, 'alive');
        assert.equal(p.body.x, x, 'frozen until Go');
        assert.ok(!jumped);
      }
    }
    assert.deepEqual(counted, [
      [3, 1],
      [2, 61],
      [1, 121],
      [0, 180],
    ]);
    assert.equal(world.round.phase, 'playing');
    assert.ok(p.body.x > x, 'moves after Go');
    assert.ok(jumped, 'a jump event for the jump sound');
    assert.equal(p.invulnerable, 0, 'the spawn protection ran out during the countdown');
  });
});
