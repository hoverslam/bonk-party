// CPU players (DESIGN.md 6). A bot presses the same buttons as a phone, so it plays by the same rules.
//
// Navigation: when a level loads, every tile a player can stand on becomes a node. The moves between
// nodes (walking, jumps, drops through platforms, falling off edges, wrapping round) are found by running
// the real physics from every node with a fixed set of button plans, so every route on the map can
// really be taken.
//
// Deciding: every few updates the bot tries the same button plans from where it really is, against where
// it expects the others to be, and takes the plan with the best outcome: stomping someone first, then the
// shortest route to its target and being above the others. Plans that get it stomped or touch a hazard
// (spikes, or a saw where the saw will be by then) lose. Trampolines and falling platforms need nothing
// special: the plans run with the real physics, and the map is built from it.
//
// Difficulty: a bot sees the others with a delay (its reaction time) and decides only every so often.
// Below Expert it also makes human mistakes: moves come out a bit wrong, it doesn't always find the best
// move, it sometimes doesn't notice someone landing on it, it notices power-ups late and cares less about
// them, and it leaves players alone for a moment after they come back. Expert plays without any of that.

import type { Player, World } from './game.js';
import { touchesSaw, touchesSpikes } from './hazards.js';
import { ITEMS, itemSize, moveItem, moveProjectile, type Box, type PowerUp, type Projectile } from './items.js';
import { ARENA_H, ARENA_W, COLS, ROWS, TILE, Tile, isPlatform, isSolid, mod, tileAt, type Level } from './level.js';
import { PHYSICS, isOutOfArena, spawnBody, stepBody, type Body, type Input } from './physics.js';
import { Button, SLOT_COUNT, type Difficulty } from './protocol.js';

const W = PHYSICS.width;
const H = PHYSICS.height;
/** Same as RULES.stompTolerance in game.ts (kept here to avoid a circular import). */
const STOMP_TOLERANCE = 4;

export type { Difficulty };

interface Skill {
  /** Reaction delay: the bot sees the others as they were this many updates ago (6). */
  delay: number;
  /** Updates between decisions. */
  interval: number;
  /** Also decides again the moment it lands. */
  thinkOnLanding: boolean;
  /** How far ahead (updates) it predicts the others, so how well it aims for heads. */
  horizon: number;
  /** Chance that a new move comes out a bit wrong: Jump held too long or too short, a turn or stop too early or too late. */
  misjudge: number;
  /** Random noise on the score of every move (in updates): it doesn't always find the best one. */
  sloppiness: number;
  /** Chance per decision of noticing that someone is about to land on its head. */
  notice: number;
  /** Chance per decision of even considering the stored power-up. */
  useItems: number;
  /** Updates before it notices a new power-up, or a box that came back. */
  itemDelay: number;
  /** How much power-ups and boxes are worth to it (1 = what they are really worth). */
  itemInterest: number;
  /** Per life of an opponent, added to how far away they seem: positive hunts the weakest, negative the leader. */
  huntWeak: number;
  /** Updates after a player comes back during which it doesn't go after them. */
  mercy: number;
  /** Updates added to the way to a player another bot is already after, so bots spread out. */
  spread: number;
}

export const SKILLS: Record<Difficulty, Skill> = {
  // About 400 ms reaction time, many mistakes, goes for the leader.
  easy: { delay: 24, interval: 18, thinkOnLanding: false, horizon: 16, misjudge: 0.5, sloppiness: 40, notice: 0.4, useItems: 0.2, itemDelay: 60, itemInterest: 0.3, huntWeak: -15, mercy: 4 * 60, spread: 60 },
  // About 230 ms.
  normal: { delay: 14, interval: 10, thinkOnLanding: false, horizon: 28, misjudge: 0.25, sloppiness: 20, notice: 0.7, useItems: 0.4, itemDelay: 30, itemInterest: 0.6, huntWeak: 0, mercy: 3 * 60, spread: 40 },
  // About 130 ms, few mistakes, goes a little for the weakest.
  hard: { delay: 8, interval: 6, thinkOnLanding: true, horizon: 44, misjudge: 0.1, sloppiness: 8, notice: 0.9, useItems: 0.7, itemDelay: 15, itemInterest: 0.85, huntWeak: 20, mercy: 2.5 * 60, spread: 20 },
  // About 60 ms, no mistakes, hunts the weakest, uses items whenever they hit.
  expert: { delay: 4, interval: 3, thinkOnLanding: true, horizon: 60, misjudge: 0, sloppiness: 0, notice: 1, useItems: 1, itemDelay: 0, itemInterest: 1, huntWeak: 40, mercy: 0, spread: 0 },
};

// --- Button plans ---------------------------------------------------------------------------

/** A short sequence of buttons: a direction, then another one, while holding Jump for a while. */
export interface Plan {
  /** -1 left, 0 none, 1 right: held for the first dirFrames updates... */
  dir: number;
  dirFrames: number;
  /** ...and this one afterwards. */
  after: number;
  /** Jump is held for this many updates from the start. */
  jump: number;
  /** Jump is pressed on the first update (on the ground: jump; with down: drop through). */
  press: boolean;
  down: boolean;
}

function plan(dir: number, dirFrames: number, after: number, jump: number, press = jump > 0, down = false): Plan {
  return { dir, dirFrames, after, jump, press, down };
}

const FOREVER = 1000;

/** Plans tried on the ground: stand, walk, every kind of jump, drop through a platform. */
const GROUND_PLANS: Plan[] = (() => {
  const plans = [plan(0, 0, 0, 0), plan(-1, 8, 0, 0), plan(1, 8, 0, 0), plan(-1, 16, 0, 0), plan(1, 16, 0, 0)];
  for (const jump of [3, 10, 30]) {
    plans.push(plan(0, 0, 0, jump));
    for (const dir of [-1, 1]) {
      plans.push(plan(0, 10, dir, jump), plan(0, 20, dir, jump), plan(dir, FOREVER, 0, jump));
      for (const frames of [8, 18]) plans.push(plan(dir, frames, 0, jump), plan(dir, frames, -dir, jump));
    }
  }
  for (const dir of [-1, 0, 1]) plans.push(plan(dir, FOREVER, 0, 1, true, true));
  return plans;
})();

/** Plans tried in the air: steering, keeping Jump held to rise higher, and the double jump if there is one. */
function airPlans(holdingJump: boolean, canDoubleJump: boolean): Plan[] {
  const plans: Plan[] = [];
  for (const dir of [-1, 0, 1]) {
    for (const frames of [8, FOREVER]) {
      plans.push(plan(dir, frames, 0, 0, false));
      if (holdingJump) plans.push(plan(dir, frames, 0, 30, false));
    }
    if (canDoubleJump) plans.push(plan(dir, FOREVER, 0, 30, true));
  }
  return plans;
}

export function planInput(p: Plan, t: number): Input {
  const dir = t < p.dirFrames ? p.dir : p.after;
  let held = dir < 0 ? Button.Left : dir > 0 ? Button.Right : 0;
  if (t < p.jump) held |= Button.Jump;
  if (p.down && t < 2) held |= Button.Down;
  return { held, jumpPressed: p.press && t === 0 };
}

// --- Running a plan with the real physics -------------------------------------------------------

/** Updates a plan takes if the bot never leaves the ground. */
function planMoves(p: Plan): number {
  return Math.max(p.dirFrames < FOREVER ? p.dirFrames : 0, p.jump, 1);
}

type Outcome = 'land' | 'kill' | 'death' | 'timeout' | 'pickup' | 'box';

interface SimResult {
  outcome: Outcome;
  frames: number;
  body: Body;
}

/** Called after every simulated update: whether the bot stomps someone, dies, takes a power-up or hits a box. */
type Check = (b: Body, t: number) => 'kill' | 'death' | 'pickup' | 'box' | null;

/**
 * Runs a plan from a body (which is not changed) until the body lands after being in the air,
 * or, if it never leaves the ground, until the plan's moves are done.
 */
function simulate(level: Level, start: Body, p: Plan, offset: number, maxFrames: number, check?: Check): SimResult {
  const b = { ...start };
  const moves = planMoves(p);
  let airborne = !b.onGround;
  for (let t = 1; t <= maxFrames; t++) {
    stepBody(level, b, planInput(p, offset + t - 1));
    if (isOutOfArena(level, b) || touchesHazard(level, b)) return { outcome: 'death', frames: t, body: b };
    const hit = check?.(b, t);
    if (hit) return { outcome: hit, frames: t, body: b };
    if (!b.onGround) airborne = true;
    else if (airborne || offset + t >= moves) return { outcome: canStop(level, b) ? 'land' : 'death', frames: t, body: b };
  }
  return { outcome: 'timeout', frames: maxFrames, body: b };
}

/** After landing: letting go of the buttons, does the body slide to a stop without touching a hazard? */
function canStop(level: Level, landed: Body): boolean {
  const b = { ...landed };
  const none: Input = { held: 0, jumpPressed: false };
  for (let t = 0; t < 30 && (b.vx !== 0 || !b.onGround); t++) {
    stepBody(level, b, none);
    if (isOutOfArena(level, b) || touchesHazard(level, b)) return false;
  }
  return true;
}

/** Spikes kill (3.2). Saws move, so they are checked with the time, in the bots' meetings check. */
function touchesHazard(level: Level, b: Body): boolean {
  return touchesSpikes(level, b.x, b.y, W, H);
}

// --- Navigation map ---------------------------------------------------------------------------

export interface NavMap {
  level: Level;
  /** Tiles a player can stand in: column and row. */
  nodes: { col: number; row: number }[];
  /** Node index per tile (row-major), -1 if nobody can stand there. */
  nodeAt: Int16Array;
  /** Shortest travel time in updates from node a to node b: dist[a * nodes.length + b]. Infinity if unreachable. */
  dist: Float64Array;
  /** Per item box ("col,row"): the nodes from which a jump hits it from below. */
  boxFrom: Map<string, number[]>;
}

function standable(level: Level, col: number, row: number): boolean {
  if (row < 0 || row >= ROWS) return false;
  const here = tileAt(level, col, row);
  // Nobody stands on spikes, or under a trampoline's pad.
  if (isSolid(here) || here === Tile.Spikes || here === Tile.Trampoline) return false;
  if (!level.wrapY && row + 1 >= ROWS) return false;
  const below = tileAt(level, col, row + 1);
  return isSolid(below) || isPlatform(below);
}

const maps = new WeakMap<Level, NavMap>();

/** Builds (once per level) the map of where players can stand and how long it takes to get between those places. */
export function navMap(level: Level): NavMap {
  const cached = maps.get(level);
  if (cached) return cached;

  const nodes: NavMap['nodes'] = [];
  const nodeAt = new Int16Array(COLS * ROWS).fill(-1);
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      if (!standable(level, col, row)) continue;
      nodeAt[row * COLS + col] = nodes.length;
      nodes.push({ col, row });
    }
  }
  const n = nodes.length;
  const dist = new Float64Array(n * n).fill(Infinity);
  const boxFrom = new Map<string, number[]>();
  const map: NavMap = { level, nodes, nodeAt, dist, boxFrom };
  const link = (a: number, b: number, cost: number) => {
    if (a !== b && cost < dist[a * n + b]!) dist[a * n + b] = cost;
  };

  nodes.forEach(({ col, row }, a) => {
    dist[a * n + a] = 0;
    const hitsBox: Check = (b) => {
      if (b.bumped && tileAt(level, b.bumped.col, b.bumped.row) === Tile.Box) {
        const key = `${b.bumped.col},${b.bumped.row}`;
        const from = boxFrom.get(key) ?? [];
        if (!from.includes(a)) boxFrom.set(key, [...from, a]);
      }
      return null;
    };
    // Walking to the next tile.
    for (const dc of [-1, 1]) {
      const c = level.wrapX ? mod(col + dc, COLS) : col + dc;
      if (c >= 0 && c < COLS && nodeAt[row * COLS + c]! >= 0) link(a, nodeAt[row * COLS + c]!, TILE / PHYSICS.walkSpeed);
    }
    // Jumps, drops and falls, from standing and from running either way.
    for (const vx of [-PHYSICS.walkSpeed, 0, PHYSICS.walkSpeed]) {
      for (const p of GROUND_PLANS) {
        const b = spawnBody(col, row);
        b.vx = vx;
        b.onGround = true;
        b.coyote = PHYSICS.coyoteUpdates;
        const r = simulate(level, b, p, 0, 180, hitsBox);
        if (r.outcome !== 'land') continue;
        const to = nodeOf(map, r.body);
        if (to >= 0) link(a, to, r.frames);
      }
    }
  });

  // Shortest routes between all nodes (Floyd-Warshall; levels have well under 200 nodes).
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      const ik = dist[i * n + k]!;
      if (ik === Infinity) continue;
      for (let j = 0; j < n; j++) {
        const d = ik + dist[k * n + j]!;
        if (d < dist[i * n + j]!) dist[i * n + j] = d;
      }
    }
  }
  maps.set(level, map);
  return map;
}

/** The node a body stands in, or -1. */
export function nodeOf(map: NavMap, b: Body): number {
  const { col, row } = cellOf(map.level, b);
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return -1;
  return map.nodeAt[row * COLS + col]!;
}

/** The node a body is standing in or will fall onto (straight down), or -1. */
export function nodeUnder(map: NavMap, b: Body): number {
  const { col, row } = cellOf(map.level, b);
  if (col < 0 || col >= COLS) return -1;
  for (let i = 0; i < ROWS; i++) {
    let r = row + i;
    if (map.level.wrapY) r = mod(r, ROWS);
    else if (r < 0) continue;
    else if (r >= ROWS) return -1;
    const node = map.nodeAt[r * COLS + col]!;
    if (node >= 0) return node;
  }
  return -1;
}

function cellOf(level: Level, b: Body): { col: number; row: number } {
  let col = Math.floor((b.x + W / 2) / TILE);
  let row = Math.floor((b.y + H - 1) / TILE);
  if (level.wrapX) col = mod(col, COLS);
  if (level.wrapY) row = mod(row, ROWS);
  return { col, row };
}

export function travelTime(map: NavMap, from: number, to: number): number {
  if (from < 0 || to < 0) return Infinity;
  return map.dist[from * map.nodes.length + to]!;
}

// --- The bots ----------------------------------------------------------------------------------

/** What a bot remembers about one player at one update. */
interface Seen {
  body: Body;
  held: number;
  alive: boolean;
  lives: number;
  invulnerable: number;
  star: number;
  stunned: number;
  /** Updates since the player became alive (came back). */
  since: number;
}

/** A predicted position of another player. */
interface Ghost {
  x: number;
  y: number;
  prevY: number;
  vy: number;
  onGround: boolean;
}

interface Opponent {
  slot: number;
  /** Predicted positions, index = updates from now (0 = now). */
  path: Ghost[];
  /** Invulnerable, invincible for this many more updates (as far as the bot knows). */
  invulnerable: number;
  star: number;
  lives: number;
  /** Updates since they came back (as far as the bot knows). */
  since: number;
}

/** Predicted positions of a moving thing (power-up or projectile), index = updates from now. */
interface Track {
  size: number;
  path: { x: number; y: number }[];
  kind: PowerUp;
}

interface BotState {
  slot: number;
  plan: Plan;
  /** Updates since the plan started. */
  t: number;
  nextThink: number;
  wasOnGround: boolean;
  /** The bot has been in the air since the plan started. */
  airborne: boolean;
  target: number | null;
  wanderNode: number;
  wanderUntil: number;
  /** Press Action on the next update. */
  action: boolean;
}

// Scoring (all in updates, lower is better).
const KILL = -1000;
const BOX = -150; // hitting an item box, if no power-up is stored
const STAR_FEAR = 1.5; // per pixel closer than STAR_RANGE to an invincible opponent
const STAR_RANGE = 160;
const DEATH = 5000;
const LOST = 300; // no route, or no landing in sight
const MIN_FRAMES = 16;
const KEEP_PLAN = 2; // a small bonus for sticking to the current plan, so bots don't dither
const ABOVE_WEIGHT = 0.3; // per pixel of being above (or below) a nearby opponent
const NEAR = 96;
const WANDER_UPDATES = 180;
const SAW_LOOKAHEAD = 30;

const IDLE: Plan = plan(0, 0, 0, 0);

/** All CPU players of a round. */
export class Bots {
  readonly map: NavMap;
  readonly skill: Skill;
  private readonly bots: BotState[];
  private readonly history: (Seen | null)[][] = [];
  private readonly random: () => number;
  private tick = 0;

  constructor(level: Level, slots: number[], difficulty: Difficulty = 'normal', random: () => number = Math.random) {
    this.map = navMap(level);
    this.skill = SKILLS[difficulty];
    this.random = random;
    this.bots = slots.map((slot) => ({
      slot,
      plan: IDLE,
      t: 0,
      nextThink: 0,
      wasOnGround: false,
      airborne: false,
      target: null,
      wanderNode: -1,
      wanderUntil: 0,
      action: false,
    }));
  }

  get slots(): number[] {
    return this.bots.map((b) => b.slot);
  }

  /**
   * Fills in the inputs of the bot slots for the next update. Call it right before stepWorld,
   * with the humans' inputs already in place: the bots remember what everyone was holding.
   */
  update(world: World, inputs: Input[]): void {
    this.tick++;
    for (const bot of this.bots) {
      const me = world.players[bot.slot];
      inputs[bot.slot] = me ? this.control(world, me, bot) : { held: 0, jumpPressed: false };
    }
    this.history.push(
      world.players.map((p, slot) =>
        p
          ? {
              body: { ...p.body },
              held: inputs[slot]?.held ?? 0,
              alive: p.state === 'alive',
              lives: p.lives,
              invulnerable: p.invulnerable,
              star: p.star,
              stunned: p.stunned,
              since: p.stateTicks,
            }
          : null,
      ),
    );
    if (this.history.length > 32) this.history.shift();
  }

  private control(world: World, me: Player, bot: BotState): Input {
    if (me.state !== 'alive') {
      bot.plan = IDLE;
      bot.t = 0;
      bot.airborne = false;
      bot.nextThink = 0;
      return { held: 0, jumpPressed: false };
    }
    const landed = me.body.onGround && !bot.wasOnGround;
    bot.wasOnGround = me.body.onGround;
    // A plan is over when the bot lands, or is done walking: then it lets go of the buttons, as the
    // plan's score assumed (simulate). Holding on until the next decision can run it into spikes.
    if (!me.body.onGround) bot.airborne = true;
    else if (bot.airborne || bot.t >= planMoves(bot.plan)) {
      bot.plan = IDLE;
      bot.t = 0;
      bot.airborne = false;
    }
    if (this.tick >= bot.nextThink || (landed && this.skill.thinkOnLanding) || this.surprised(world, me.slot) || this.endangered(world, me, bot)) {
      this.think(world, me, bot);
      bot.nextThink = this.tick + this.skill.interval;
    }
    const input = planInput(bot.plan, bot.t++);
    if (bot.action) {
      input.held |= Button.Action;
      input.actionPressed = true;
      bot.action = false;
    }
    return input;
  }

  /**
   * Did the last update end what the plan was scored for: bouncing off someone's head, taking a power-up,
   * hitting a box? Plans are only scored up to there, so the bot decides again.
   */
  private surprised(world: World, slot: number): boolean {
    return world.events.some(
      (e) => (e.type === 'stomp' && e.killer === slot) || ((e.type === 'bounce' || e.type === 'pickup' || e.type === 'boxHit') && e.slot === slot),
    );
  }

  /**
   * Is the current plan running into spikes or a saw (or standing where a saw will come)? Hazards
   * are always in plain sight and saws keep to their routes, so the bot sees that at once,
   * without its reaction delay, and decides again before its next turn.
   */
  private endangered(world: World, me: Player, bot: BotState): boolean {
    const danger = this.danger(world, me);
    const r = simulate(world.level, me.body, bot.plan, bot.t, 60, danger);
    return r.outcome === 'death' || (r.outcome === 'land' && this.sawComing(world.level, r, danger));
  }

  /** Picks the plan with the best outcome from here. */
  private think(world: World, me: Player, bot: BotState): void {
    const { skill } = this;
    const opponents = this.predict(bot.slot);
    const items = this.trackItems(world);
    const shots = this.trackShots(world, bot.slot);
    const goal = this.chooseGoal(world, me, bot, opponents);
    // Sometimes it doesn't see that someone is about to land on it.
    const aware = skill.notice >= 1 || this.random() < skill.notice;
    const check = this.meetings(world, me, opponents, items, shots, aware);
    const level = world.level;
    const holdingJump = (planInput(bot.plan, Math.max(0, bot.t - 1)).held & Button.Jump) !== 0;
    const value = (kind: PowerUp | null) => (kind ? this.itemValue(me, kind) * skill.itemInterest : 0);
    const pickedUp = (r: SimResult) => value(items.find((i) => touchesTrack(level, r.body, i, r.frames))?.kind ?? null);

    const danger = this.danger(world, me);
    const noise = () => (skill.sloppiness > 0 ? this.random() * skill.sloppiness : 0);
    const evaluate = (p: Plan, offset: number) => this.cost(level, me, p, offset, goal, opponents, check, danger, pickedUp) + noise();
    // A sloppy bot also sticks to what it was doing longer, so it doesn't dither.
    let best = { plan: bot.plan, offset: bot.t, cost: evaluate(bot.plan, bot.t) - KEEP_PLAN - skill.sloppiness / 2 };
    for (const p of me.body.onGround ? GROUND_PLANS : airPlans(holdingJump, me.body.airJumpsLeft > 0)) {
      const cost = evaluate(p, 0);
      if (cost < best.cost) best = { plan: p, offset: 0, cost };
    }
    if (me.item && me.cooldown === 0 && this.random() < skill.useItems) bot.action = this.shouldUse(world, me, opponents);

    let chosen = best.plan;
    if (best.offset === 0 && skill.misjudge > 0 && this.random() < skill.misjudge) {
      // A mistake, not a suicide: if the move gone wrong would kill it, it does the move right.
      const wrong = this.misjudge(chosen);
      if (simulate(level, me.body, wrong, 0, 120, check).outcome !== 'death') chosen = wrong;
    }
    bot.plan = chosen;
    bot.t = best.offset;
    if (best.offset === 0) bot.airborne = !me.body.onGround;
  }

  /**
   * How good a plan is: a stomp is best, then power-ups and boxes, then the time to the goal;
   * getting killed is worst.
   */
  private cost(
    level: Level,
    me: Player,
    p: Plan,
    offset: number,
    goal: number,
    opponents: Opponent[],
    check: Check,
    danger: Check,
    pickedUp: (r: SimResult) => number,
  ): number {
    const r = simulate(level, me.body, p, offset, 120, check);
    if (r.outcome === 'kill' || r.outcome === 'pickup' || r.outcome === 'box') {
      // Only go for it if the plan is safe even when it doesn't work out (the opponent or item moves).
      if (simulate(level, me.body, p, offset, 120, danger).outcome === 'death') return DEATH;
      if (r.outcome === 'kill') return KILL + r.frames;
      if (r.outcome === 'box') return (me.item ? BOX / 3 : BOX) * this.skill.itemInterest + r.frames;
      return r.frames - pickedUp(r);
    }
    if (r.outcome === 'death') return DEATH - r.frames;
    // Where it ends up must stay safe for a moment: a saw may be on its way there.
    if (r.outcome === 'land' && this.sawComing(level, r, danger)) return DEATH - r.frames - SAW_LOOKAHEAD;
    // Every plan counts at least MIN_FRAMES: walking off from standing still gains little in a few
    // updates, and must still look better than standing there.
    let cost = Math.max(r.frames, MIN_FRAMES);
    if (goal >= 0) cost += this.timeToGoal(r.body, goal);
    if (r.outcome === 'timeout') cost += LOST;
    // Being above a nearby opponent is good (they can be stomped), being below them is dangerous.
    for (const o of opponents) {
      const g = o.path[Math.min(r.frames, o.path.length - 1)]!;
      if (Math.abs(wrapDelta(r.body.x, g.x, ARENA_W, level.wrapX)) >= NEAR) continue;
      const above = clamp(wrapDelta(r.body.y, g.y, ARENA_H, level.wrapY), -NEAR, NEAR);
      cost -= above * ABOVE_WEIGHT;
    }
    // Keep away from invincible opponents (unless invincible too).
    for (const o of opponents) {
      if (o.star - r.frames <= 0 || me.star - r.frames > 0) continue;
      const g = o.path[Math.min(r.frames, o.path.length - 1)]!;
      const dist = Math.hypot(wrapDelta(r.body.x, g.x, ARENA_W, level.wrapX), wrapDelta(r.body.y, g.y, ARENA_H, level.wrapY));
      cost += Math.max(0, STAR_RANGE - dist) * STAR_FEAR;
    }
    return cost;
  }

  /** After landing: does a saw run into the bot if it stays there for the next SAW_LOOKAHEAD updates? */
  private sawComing(level: Level, r: SimResult, danger: Check): boolean {
    if (level.saws.length === 0) return false;
    const b = { ...r.body };
    const none: Input = { held: 0, jumpPressed: false };
    for (let t = 1; t <= SAW_LOOKAHEAD; t++) {
      stepBody(level, b, none);
      if (danger(b, r.frames + t)) return true;
    }
    return false;
  }

  /** How much a power-up is worth to this bot right now, in updates of travel. */
  private itemValue(me: Player, kind: PowerUp): number {
    switch (kind) {
      case 'life':
        return me.lives < ITEMS.maxLives ? 400 : 0;
      case 'star':
        return 400;
      case 'shield':
        return me.shield > 0 ? 50 : 300;
      case 'doubleJump':
        return me.body.airJumps > 0 ? 0 : 200;
      default:
        return me.item ? 80 : 300;
    }
  }

  /** Where the loose power-ups it has noticed will slide in the next updates. */
  private trackItems(world: World): Track[] {
    return world.items.filter((item) => item.ticks >= this.skill.itemDelay).map((item) => {
      const m = { ...item };
      const path: Track['path'] = [];
      for (let t = 0; t <= 120; t++) {
        path.push({ x: m.x, y: m.y });
        moveItem(world.level, m);
      }
      return { size: ITEMS.itemSize, path, kind: item.kind };
    });
  }

  /** Where the others' fireballs and spiked balls will fly. */
  private trackShots(world: World, self: number): Track[] {
    return world.projectiles
      .filter((shot) => shot.owner !== self)
      .map((shot) => {
        const m: Projectile = { ...shot };
        const path: Track['path'] = [];
        for (let t = 0; t <= 90; t++) {
          path.push({ x: m.x, y: m.y });
          if (!moveProjectile(world.level, m)) break;
        }
        return { size: itemSize(shot.kind), path, kind: shot.kind };
      });
  }

  /** Fire, throw or POW now? Only if the shot would hit someone (as far as the bot can tell). */
  private shouldUse(world: World, me: Player, opponents: Opponent[]): boolean {
    const level = world.level;
    const b = me.body;
    const targets = opponents.filter((o) => o.star <= 0);
    if (me.item === 'pow') {
      // Worth it if an opponent is standing on the ground nearby: they get stunned and can be stomped.
      return targets.some((o) => {
        const g = o.path[0]!;
        return g.onGround && Math.hypot(wrapDelta(b.x, g.x, ARENA_W, level.wrapX), wrapDelta(b.y, g.y, ARENA_H, level.wrapY)) < 220;
      });
    }
    const kind = me.item === 'fireball' ? 'fireball' : 'spikedBall';
    const size = itemSize(kind);
    const dir = b.facingLeft ? -1 : 1;
    const cx = b.x + W / 2;
    const shot: Projectile =
      kind === 'fireball'
        ? { id: 0, kind, owner: me.slot, x: cx - size / 2 + dir * (W / 2 + size / 2), y: b.y + 8, vx: dir * ITEMS.fireballSpeed, vy: 0, onGround: false, ticks: 0, rolled: 0 }
        : { id: 0, kind, owner: me.slot, x: cx - size / 2, y: b.y - size, vx: dir * ITEMS.ballThrowX + b.vx / 2, vy: -ITEMS.ballThrowY, onGround: false, ticks: 0, rolled: 0 };
    for (let t = 1; t <= 90; t++) {
      if (!moveProjectile(level, shot)) return false;
      for (const o of targets) {
        if (t >= o.path.length || o.invulnerable - t > 0) continue;
        const g = o.path[t]!;
        if (boxesTouch(level, g.x, g.y, W, H, shot.x, shot.y, size, size)) return true;
      }
    }
    return false;
  }

  /**
   * Travel time from a body to the goal node, to the pixel: the walk to the center of this tile or a
   * neighbor, plus the route from there. Per-tile times alone would make a few steps look like no progress.
   */
  private timeToGoal(b: Body, goal: number): number {
    const { level, nodes, nodeAt } = this.map;
    const here = nodeUnder(this.map, b);
    if (here < 0) return LOST;
    const { col, row } = nodes[here]!;
    const cx = b.x + W / 2;
    let best = Infinity;
    for (const dc of [-1, 0, 1]) {
      const c = level.wrapX ? mod(col + dc, COLS) : col + dc;
      if (c < 0 || c >= COLS) continue;
      const node = nodeAt[row * COLS + c]!;
      if (node < 0) continue;
      const walk = Math.abs(wrapDelta(cx, c * TILE + TILE / 2, ARENA_W, level.wrapX)) / PHYSICS.walkSpeed;
      best = Math.min(best, walk + travelTime(this.map, node, goal));
    }
    return Number.isFinite(best) ? best : LOST;
  }

  /**
   * Detects, during a simulated plan: stomping an opponent or being stomped, touching while someone
   * is invincible, being hit by a projectile, taking a power-up, hitting an item box.
   */
  private meetings(world: World, me: Player, opponents: Opponent[], items: Track[], shots: Track[], aware: boolean): Check {
    const level = world.level;
    const { wrapX, wrapY } = level;
    const danger = this.danger(world, me);
    return (b, t) => {
      if (danger(b, t)) return 'death';
      const safe = me.invulnerable - t > 0 || me.star - t > 0;
      for (const o of opponents) {
        if (t >= o.path.length) continue;
        const g = o.path[t]!;
        if (Math.abs(wrapDelta(b.x, g.x, ARENA_W, wrapX)) >= W || Math.abs(wrapDelta(b.y, g.y, ARENA_H, wrapY)) >= H) continue;
        const theyStar = o.star - t > 0;
        const theySafe = o.invulnerable - t > 0 || theyStar;
        if (theyStar && !safe) return 'death';
        if (me.star - t > 0 && !theySafe) return 'kill';
        if (b.vy > 0 && wrapDelta(b.prevY, g.prevY, ARENA_H, wrapY) - H >= -STOMP_TOLERANCE) {
          if (!theySafe) return 'kill';
          continue;
        }
        if (aware && g.vy > 0 && wrapDelta(g.prevY, b.prevY, ARENA_H, wrapY) - H >= -STOMP_TOLERANCE && !safe) return 'death';
      }
      if (!safe) for (const s of shots) if (touchesTrack(level, b, s, t)) return 'death';
      for (const i of items) if (touchesTrack(level, b, i, t) && this.itemValue(me, i.kind) > 0) return 'pickup';
      if (b.bumped) {
        const { col, row } = b.bumped;
        if (world.boxes.some((box) => box.col === col && box.row === row && this.noticed(box))) return 'box';
      }
      return null;
    };
  }

  /** Touching a saw where it will be at update t (the saws' routes are known, no reaction delay needed). */
  private danger(world: World, me: Player): Check {
    const level = world.level;
    if (level.saws.length === 0) return () => null;
    return (b, t) => (me.invulnerable - t <= 0 && me.star - t <= 0 && touchesSaw(level, world.sawTicks + t, b.x, b.y, W, H) ? 'death' : null);
  }

  /**
   * Where the others will be: the bot only knows where they were `delay` updates ago and what
   * they were holding, and assumes they keep holding the same direction.
   */
  private predict(self: number): Opponent[] {
    const { delay, horizon } = this.skill;
    const seen = this.history[Math.max(0, this.history.length - delay)];
    if (!seen) return [];
    const age = Math.min(delay, this.history.length);
    const level = this.map.level;
    const opponents: Opponent[] = [];
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      const s = seen[slot];
      if (slot === self || !s || !s.alive) continue;
      const b = { ...s.body };
      const input: Input = { held: s.held & (Button.Left | Button.Right | Button.Jump), jumpPressed: false };
      const none: Input = { held: 0, jumpPressed: false };
      const path: Ghost[] = [];
      for (let t = 0; t < age + horizon; t++) {
        if (t >= age) path.push({ x: b.x, y: b.y, prevY: b.prevY, vy: b.vy, onGround: b.onGround });
        stepBody(level, b, s.stunned - t > 0 ? none : input); // stunned: can't move (5.2)
      }
      path.push({ x: b.x, y: b.y, prevY: b.prevY, vy: b.vy, onGround: b.onGround });
      opponents.push({ slot, path, invulnerable: s.invulnerable - age, star: s.star - age, lives: s.lives, since: s.since + age });
    }
    return opponents;
  }

  /**
   * The node to head for: below the chosen opponent (nearest, and by difficulty the weakest or the
   * leader, preferring one no other bot is after), a power-up or an item box worth the trip, or a
   * random place if nobody is around.
   */
  private chooseGoal(world: World, me: Player, bot: BotState, opponents: Opponent[]): number {
    const here = nodeUnder(this.map, me.body);
    const time = (node: number) => {
      const t = travelTime(this.map, here, node);
      return Number.isFinite(t) ? t : LOST;
    };
    let best: { slot: number | null; node: number; score: number } | null = null;
    const consider = (slot: number | null, node: number, score: number) => {
      if (node >= 0 && (!best || score < best.score)) best = { slot, node, score };
    };
    const { huntWeak, mercy, spread, itemDelay, itemInterest } = this.skill;
    for (const o of opponents) {
      if (o.star > 30 && me.star <= 0) continue; // never chase an invincible player
      if (o.since < mercy) continue; // just came back: leave them alone for a moment
      let score = time(nodeUnder(this.map, ghostBody(o.path[0]!))) + huntWeak * o.lives;
      if (o.invulnerable > 30) score += 60;
      if (o.slot === bot.target) score -= 30;
      if (spread > 0 && this.bots.some((b) => b !== bot && b.target === o.slot && world.players[b.slot]?.state === 'alive')) score += spread;
      consider(o.slot, nodeUnder(this.map, ghostBody(o.path[0]!)), score);
    }
    if (me.star <= 60) {
      for (const item of world.items) {
        if (item.ticks < itemDelay) continue;
        const node = this.nodeBelow(item.x + ITEMS.itemSize / 2, item.y + ITEMS.itemSize - 1);
        const t = time(node);
        if (t < ITEMS.itemLifetime - item.ticks) consider(null, node, t + 100 - this.itemValue(me, item.kind) * itemInterest);
      }
      for (const box of world.boxes) {
        if (!this.noticed(box)) continue;
        // Go where a jump (or a trampoline) reaches it: the nearest of those places.
        for (const node of this.map.boxFrom.get(`${box.col},${box.row}`) ?? []) consider(null, node, time(node) + 100 - (me.item ? 50 : 200) * itemInterest);
      }
    }
    const chosen = best as { slot: number | null; node: number; score: number } | null;
    if (chosen) {
      bot.target = chosen.slot;
      return chosen.node;
    }
    bot.target = null;
    if (this.tick >= bot.wanderUntil || bot.wanderNode === here) {
      bot.wanderNode = Math.floor(this.random() * this.map.nodes.length);
      bot.wanderUntil = this.tick + WANDER_UPDATES;
    }
    return bot.wanderNode;
  }

  /** An item box that can be hit and has been there long enough for the bot to notice it. */
  private noticed(box: Box): boolean {
    return box.state === 'idle' && box.ticks >= this.skill.itemDelay;
  }

  /** The node at or below a point (straight down), or -1. */
  private nodeBelow(x: number, y: number): number {
    const b = spawnBody(0, 0);
    b.x = x - W / 2;
    b.y = y - H + 1;
    return nodeUnder(this.map, b);
  }

  /** The same move, a bit off: Jump held too long or too short, turned or stopped too early or too late. */
  private misjudge(p: Plan): Plan {
    const off = (n: number) => Math.round((this.random() * 2 - 1) * n);
    return {
      ...p,
      jump: p.jump > 0 ? Math.max(1, p.jump + off(6)) : 0,
      dirFrames: p.dirFrames >= FOREVER ? p.dirFrames : Math.max(0, p.dirFrames + off(8)),
    };
  }
}

/** Does the body touch a tracked thing at update t? */
function touchesTrack(level: Level, b: Body, track: Track, t: number): boolean {
  const p = track.path[t];
  if (!p) return false;
  return boxesTouch(level, b.x, b.y, W, H, p.x, p.y, track.size, track.size);
}

function boxesTouch(level: Level, ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean {
  const dx = wrapDelta(ax + aw / 2, bx + bw / 2, ARENA_W, level.wrapX);
  const dy = wrapDelta(ay + ah / 2, by + bh / 2, ARENA_H, level.wrapY);
  return Math.abs(dx) < (aw + bw) / 2 && Math.abs(dy) < (ah + bh) / 2;
}

function ghostBody(g: Ghost): Body {
  const b = spawnBody(0, 0);
  b.x = g.x;
  b.y = g.y;
  return b;
}

/** b - a, the short way round on a wrapping axis. */
function wrapDelta(a: number, b: number, size: number, wrap: boolean): number {
  let d = b - a;
  if (wrap) {
    if (d > size / 2) d -= size;
    else if (d < -size / 2) d += size;
  }
  return d;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
