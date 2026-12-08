// Item boxes and power-ups (DESIGN.md 5), and bots using them (6).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Bots } from '../shared/bots.js';
import { addPlayer, createWorld, givePowerUp, stepWorld, type GameEvent, type Player, type World } from '../shared/game.js';
import { ITEMS, pickPowerUp } from '../shared/items.js';
import { TILE, Tile, parseLevel, tileAt, type Level } from '../shared/level.js';
import { PHYSICS, type Input } from '../shared/physics.js';
import { Button } from '../shared/protocol.js';

const EMPTY = '.....................';
const FLOOR = '#####################';

function level(rows: string[], wrapY = false): Level {
  const map = [...Array.from({ length: 15 - rows.length }, () => EMPTY), ...rows];
  if (!map.some((r) => r.includes('S'))) map[0] = 'S' + EMPTY.slice(1);
  return parseLevel({ name: 'test', background: 'Blue', terrain: 'grass', platforms: 'wood', music: 'level1', wrapX: true, wrapY, map });
}

/** Open ground: a floor at row 13 (players stand at y = 13 * 32 - 26). */
const ground = level([EMPTY, FLOOR, FLOOR]);
const FLOOR_Y = 13 * TILE - PHYSICS.height;

function alive(world: World, slot: number, x: number, y = FLOOR_Y): Player {
  const p = addPlayer(world, slot);
  p.state = 'alive';
  p.invulnerable = 0;
  Object.assign(p.body, { x, y, prevX: x, prevY: y, vx: 0, vy: 0, onGround: y === FLOOR_Y });
  return p;
}

const IDLE: Input = { held: 0, jumpPressed: false };

/** Runs n updates; inputs[slot] is called with the update number. Returns all events. */
function run(world: World, n: number, inputs: ((i: number) => Input)[] = []): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < n; i++) {
    stepWorld(world, [0, 1, 2, 3].map((s) => inputs[s]?.(i) ?? IDLE));
    events.push(...world.events);
  }
  return events;
}

const press = (held: number) => (i: number) => ({ held, jumpPressed: i === 0 && (held & Button.Jump) !== 0, actionPressed: i === 0 && (held & Button.Action) !== 0 });
const fire = () => (i: number): Input => ({ held: i === 0 ? Button.Action : 0, jumpPressed: false, actionPressed: i === 0 });

describe('item boxes', () => {
  // A box 3 rows above the floor, right above a player.
  const boxLevel = level(['.........?...........', EMPTY, EMPTY, EMPTY, FLOOR, FLOOR]);

  test('hitting a box from below breaks it, lets a power-up out, and the box comes back later', () => {
    const world = createWorld(boxLevel, { random: () => 0.3 });
    const p = alive(world, 0, 9 * TILE + 6);
    const events = run(world, 40, [press(Button.Jump)]);
    assert.ok(events.some((e) => e.type === 'boxHit' && e.slot === 0));
    assert.ok(events.some((e) => e.type === 'boxBreak'));
    assert.equal(tileAt(world.level, 9, 9), Tile.Empty, 'the broken box is open');
    assert.equal(tileAt(boxLevel, 9, 9), Tile.Box, 'the level file itself is not changed');
    assert.ok(world.items.length === 1 || events.some((e) => e.type === 'pickup'), 'a power-up came out');

    p.body.x = 2 * TILE; // out of the way
    run(world, ITEMS.boxRespawnTicks + 10);
    assert.equal(world.boxes[0]!.state, 'idle');
    assert.equal(tileAt(world.level, 9, 9), Tile.Box);
  });

  test('a loose power-up slides along the ground, turns at walls and disappears after 10 seconds', () => {
    const walls = level(['#........?.........##', '#..................##', '#..................##', '#..................##', FLOOR, FLOOR]);
    const world = createWorld(walls, { random: () => 0.9 });
    world.boxes[0]!.state = 'hit';
    run(world, ITEMS.boxHitTicks + 1);
    const item = world.items[0]!;
    assert.equal(item.vx, ITEMS.itemSpeed);
    let turned = false;
    for (let i = 0; i < 400 && world.items.length > 0; i++) {
      run(world, 1);
      if (item.vx < 0) turned = true;
    }
    assert.ok(turned, 'turned at the wall');
    run(world, ITEMS.itemLifetime);
    assert.equal(world.items.length, 0);
  });

  test('Power-ups Off: no boxes at all', () => {
    const world = createWorld(boxLevel, { boxRespawnTicks: null });
    assert.equal(world.boxes.length, 0);
    assert.equal(tileAt(world.level, 9, 9), Tile.Empty);
  });

  test('power-ups come out by weight', () => {
    let r = 0;
    const counts: Record<string, number> = {};
    for (let i = 0; i < 1100; i++) {
      const kind = pickPowerUp(() => ((r += 0.618034) % 1));
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    assert.ok(Math.abs(counts.fireball! / counts.life! - 2) < 0.2, JSON.stringify(counts));
    assert.equal(Object.keys(counts).length, 7);
  });
});

describe('power-ups', () => {
  test('picking one up: extra life (at most 10), and a new active power-up replaces the stored one', () => {
    const world = createWorld(ground);
    const p = alive(world, 0, 100);
    world.items.push({ id: 1, kind: 'life', x: 104, y: FLOOR_Y + 10, vx: 0, vy: 0, onGround: true, ticks: 0 });
    const events = run(world, 1);
    assert.equal(p.lives, 6);
    assert.ok(events.some((e) => e.type === 'pickup' && e.kind === 'life'));
    p.lives = 10;
    givePowerUp(world, p, 'life');
    assert.equal(p.lives, 10);

    givePowerUp(world, p, 'fireball');
    assert.deepEqual([p.item, p.uses], ['fireball', 3]);
    givePowerUp(world, p, 'pow');
    assert.deepEqual([p.item, p.uses], ['pow', 1]);
  });

  test('invincible: touching kills the opponent, stomping it kills the stomper, falling out still kills', () => {
    const world = createWorld(ground);
    const star = alive(world, 0, 100);
    const other = alive(world, 1, 130);
    givePowerUp(world, star, 'star');
    run(world, 30, [press(Button.Right)]);
    assert.equal(other.deaths, 1);
    assert.equal(star.kills, 1);

    const world2 = createWorld(ground);
    const star2 = alive(world2, 0, 100);
    const stomper = alive(world2, 1, 100, FLOOR_Y - 60);
    givePowerUp(world2, star2, 'star');
    run(world2, 30);
    assert.equal(stomper.deaths, 1, 'the stomper died');
    assert.equal(star2.deaths, 0);

    const pit = createWorld(level([EMPTY, EMPTY, EMPTY]));
    const faller = alive(pit, 0, 100, 13 * TILE);
    givePowerUp(pit, faller, 'star');
    run(pit, 60);
    assert.equal(faller.deaths, 1, 'falling out of the arena kills even when invincible');
  });

  test('double jump: one extra jump in mid-air, again after landing', () => {
    const world = createWorld(ground);
    const p = alive(world, 0, 100);
    const highest = (jumps: number[]) => {
      p.body.y = p.body.prevY = FLOOR_Y;
      p.body.vy = 0;
      let top = FLOOR_Y;
      for (let i = 0; i < 120; i++) {
        stepWorld(world, [{ held: Button.Jump, jumpPressed: jumps.includes(i) }]);
        top = Math.min(top, p.body.y);
      }
      return FLOOR_Y - top;
    };
    const single = highest([0, 20]);
    givePowerUp(world, p, 'doubleJump');
    const double = highest([0, 20]);
    assert.ok(single < 120, `single jump ${single}`);
    assert.ok(double > single + 60, `double jump ${double} vs ${single}`);
    assert.ok(highest([0, 20, 30]) < double + 10, 'only one extra jump in the air');
    assert.ok(highest([0, 20]) > single + 60, 'the extra jump is back after landing');
  });

  test('shield: takes one stomp and bounces the player away, the next stomp kills', () => {
    const world = createWorld(ground);
    const victim = alive(world, 0, 100);
    const stomper = alive(world, 1, 96, FLOOR_Y - 60);
    givePowerUp(world, victim, 'shield');
    const events = run(world, 20);
    assert.ok(events.some((e) => e.type === 'shieldBreak' && e.slot === 0));
    assert.equal(victim.deaths, 0);
    assert.equal(victim.shield, 0);
    assert.ok(victim.body.x > 100, 'bounced away from the stomper');

    run(world, 60); // the grace period ends
    Object.assign(stomper.body, { x: victim.body.x, y: victim.body.y - 60, prevX: victim.body.x, prevY: victim.body.y - 60, vx: 0, vy: 0 });
    run(world, 20);
    assert.equal(victim.deaths, 1);
  });

  test('fireball: 3 shots that bounce along the floor and kill; kills count for the shooter', () => {
    const world = createWorld(ground);
    const shooter = alive(world, 0, 100);
    const target = alive(world, 1, 300);
    givePowerUp(world, shooter, 'fireball');
    const events = run(world, 60, [fire()]);
    assert.ok(events.some((e) => e.type === 'use' && e.kind === 'fireball'));
    assert.equal(shooter.uses, 2);
    assert.equal(target.deaths, 1);
    assert.equal(shooter.kills, 1);
    assert.ok(events.some((e) => e.type === 'death' && e.cause === 'fireball' && e.killer === 0));
    run(world, 30, [fire()]);
    run(world, 30, [fire()]);
    assert.equal(shooter.item, null, 'all 3 shots used');
  });

  test('a fireball bounces and burns out; the shooter is never hit by it', () => {
    const world = createWorld(ground);
    const shooter = alive(world, 0, 100);
    givePowerUp(world, shooter, 'fireball');
    run(world, 1, [fire()]);
    const shot = world.projectiles[0]!;
    let bounced = false;
    for (let i = 0; i < 60; i++) {
      run(world, 1);
      if (shot.vy < 0) bounced = true;
    }
    assert.ok(bounced);
    run(world, ITEMS.fireballTicks);
    assert.equal(world.projectiles.length, 0);
    assert.equal(shooter.deaths, 0);
  });

  test('spiked ball: thrown in an arc, rolls for 3 seconds, kills on touch', () => {
    const world = createWorld(ground);
    const thrower = alive(world, 0, 100);
    givePowerUp(world, thrower, 'spikedBall');
    run(world, 1, [fire()]);
    assert.equal(thrower.item, null);
    const ball = world.projectiles[0]!;
    assert.ok(ball.vy < 0, 'thrown upwards');
    run(world, 40);
    assert.ok(ball.onGround && ball.rolled > 0, 'rolling');
    const victim = alive(world, 1, ball.x + 40);
    run(world, 30);
    assert.equal(victim.deaths, 1);
    run(world, ITEMS.ballRollTicks);
    assert.equal(world.projectiles.length, 0);
  });

  test('POW stuns opponents on the ground for 2 seconds, not those in the air; a stomp on them counts', () => {
    const world = createWorld(ground);
    const user = alive(world, 0, 100, FLOOR_Y - 80); // in the air: not affected anyway, it's the user
    const grounded = alive(world, 1, 300);
    const flying = alive(world, 2, 500, FLOOR_Y - 100);
    givePowerUp(world, user, 'pow');
    run(world, 1, [fire()]);
    assert.ok(grounded.stunned >= ITEMS.stunTicks - 1, `stunned ${grounded.stunned}`);
    assert.equal(flying.stunned, 0);
    const x = grounded.body.x;
    run(world, 60, [() => IDLE, () => ({ held: Button.Right, jumpPressed: false })]);
    assert.equal(grounded.body.x, x, "stunned players can't move");

    Object.assign(user.body, { x, y: FLOOR_Y - 60, prevX: x, prevY: FLOOR_Y - 60, vx: 0, vy: 0 });
    const events = run(world, 20);
    assert.ok(events.some((e) => e.type === 'stomp' && e.victim === 1));
    run(world, ITEMS.stunTicks);
  });

  test('power-ups are lost on death', () => {
    const world = createWorld(ground);
    const p = alive(world, 0, 100);
    alive(world, 1, 96, FLOOR_Y - 60);
    for (const kind of ['fireball', 'star', 'shield', 'doubleJump'] as const) givePowerUp(world, p, kind);
    p.star = 0; // so the stomp can land
    p.shield = 0;
    run(world, 120);
    assert.equal(p.deaths, 1);
    assert.deepEqual([p.item, p.star, p.shield, p.body.airJumps], [null, 0, 0, 0]);
  });
});

describe('bots and power-ups', () => {
  test('a bot fires at an opponent in front of it', () => {
    const world = createWorld(ground);
    const bot = alive(world, 0, 100);
    alive(world, 1, 260);
    bot.body.facingLeft = false;
    givePowerUp(world, bot, 'fireball');
    const bots = new Bots(ground, [0], 'hard', () => 0.5);
    const inputs: Input[] = [];
    let fired = false;
    for (let i = 0; i < 30 && !fired; i++) {
      inputs[1] = IDLE;
      bots.update(world, inputs);
      stepWorld(world, inputs);
      fired = world.events.some((e) => e.type === 'use');
    }
    assert.ok(fired);
  });

  test('a bot goes for a power-up lying nearby', () => {
    const world = createWorld(ground);
    alive(world, 0, 100);
    world.items.push({ id: 1, kind: 'shield', x: 400, y: FLOOR_Y + 10, vx: 0, vy: 0, onGround: true, ticks: 0 });
    const bots = new Bots(ground, [0], 'normal', () => 0.5);
    const inputs: Input[] = [];
    let taken = false;
    for (let i = 0; i < 180 && !taken; i++) {
      bots.update(world, inputs);
      stepWorld(world, inputs);
      taken = world.events.some((e) => e.type === 'pickup' && e.slot === 0);
    }
    assert.ok(taken);
  });
});
