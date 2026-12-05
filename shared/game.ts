// The game world and its rules (DESIGN.md 3.2-3.6, 5, 7): a level, the players in it, stomps,
// power-ups, hazards, lives, deaths, respawns and the end of a round. Runs on the TV, one step per fixed update.

import {
  ITEMS,
  POWER_UPS,
  findBoxes,
  itemSize,
  moveItem,
  moveProjectile,
  pickPowerUp,
  type ActiveItem,
  type Box,
  type Item,
  type PowerUp,
  type Projectile,
} from './items.js';
import { HAZARDS, findFallingPlatforms, sawAt, touchesSaw, touchesSpikes, type FallingPlatform } from './hazards.js';
import { ARENA_H, ARENA_W, COLS, ROWS, TILE, Tile, mod, type Level } from './level.js';
import { DOUBLE_JUMP_SPIN, PHYSICS, isOutOfArena, shiftX, spawnBody, stepBody, wrapBody, type Body, type Input } from './physics.js';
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
  /** "3, 2, 1, Go!" before a round: one second each (3.1). */
  countdownTicks: 3 * SECOND,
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
  /** The stored active power-up and how many uses it has left (5.2). */
  item: ActiveItem | null;
  uses: number;
  /** Updates left of each timed power-up, and of being stunned by a POW. */
  star: number;
  shield: number;
  stunned: number;
  /** Updates until Action works again. */
  cooldown: number;
}

/** 'hazard': spikes or a saw. Like a fall, it has no killer (3.2). */
export type DeathCause = 'stomp' | 'fall' | 'hazard' | 'star' | 'fireball' | 'spikedBall';

export type GameEvent =
  | { type: 'spawn'; slot: number }
  | { type: 'appear'; slot: number }
  | { type: 'stomp'; killer: number; victim: number }
  | { type: 'bounce'; slot: number } // stomped an invulnerable player
  | { type: 'death'; slot: number; killer: number | null; cause: DeathCause; final: boolean }
  | { type: 'roundOver'; winner: number | null }
  | { type: 'boxHit'; slot: number; col: number; row: number }
  | { type: 'boxBreak'; col: number; row: number; item: PowerUp }
  | { type: 'boxBack'; col: number; row: number }
  | { type: 'pickup'; slot: number; kind: PowerUp; x: number; y: number }
  | { type: 'use'; slot: number; kind: ActiveItem }
  | { type: 'stun'; slot: number; by: number }
  | { type: 'shieldBreak'; slot: number }
  | { type: 'jump'; slot: number }
  | { type: 'doubleJump'; slot: number }
  | { type: 'trampoline'; slot: number; col: number; row: number }
  /** A falling platform starts to drop, and comes back. */
  | { type: 'platformFalls'; col: number; row: number }
  | { type: 'platformBack'; col: number; row: number }
  /** Round start: 3, 2, 1, then 0 for Go (3.1). */
  | { type: 'countdown'; n: number };

export interface Round {
  /** 'countdown': players are frozen until Go; 'ending': the round is decided and results follow shortly. */
  phase: 'countdown' | 'playing' | 'ending' | 'over';
  /** Updates left until Go. */
  countdown: number;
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
  /** Item boxes, the power-ups that came out of them, and fireballs and spiked balls in flight. */
  boxes: Box[];
  items: Item[];
  projectiles: Projectile[];
  nextId: number;
  /** Updates until a broken box comes back; null: power-ups are off, no boxes. */
  boxRespawnTicks: number | null;
  platforms: FallingPlatform[];
  /** Updates the saws have moved: they stand still during the countdown, like the players. */
  sawTicks: number;
}

export interface WorldOptions {
  lives?: number;
  random?: () => number;
  /** Power-ups setting (5.1): box respawn time in updates, or null for Off. */
  boxRespawnTicks?: number | null;
  /** Updates of "3, 2, 1" before the round starts (RULES.countdownTicks); 0 starts right away. */
  countdown?: number;
}

export function createWorld(source: Level, opts: WorldOptions = {}): World {
  // The world gets its own copy of the tiles: boxes break and come back.
  const level: Level = { ...source, tiles: [...source.tiles] };
  const boxRespawnTicks = opts.boxRespawnTicks === undefined ? ITEMS.boxRespawnTicks : opts.boxRespawnTicks;
  const boxes = findBoxes(level);
  if (boxRespawnTicks === null) for (const b of boxes) setTile(level, b.col, b.row, Tile.Empty);
  return {
    level,
    players: Array.from({ length: SLOT_COUNT }, () => null),
    tick: 0,
    random: opts.random ?? Math.random,
    events: [],
    round: { phase: opts.countdown ? 'countdown' : 'playing', countdown: opts.countdown ?? 0, winner: null, endTicks: 0 },
    lives: opts.lives ?? RULES.lives,
    boxes: boxRespawnTicks === null ? [] : boxes,
    items: [],
    projectiles: [],
    nextId: 1,
    boxRespawnTicks,
    platforms: findFallingPlatforms(level),
    sawTicks: 0,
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
    item: null,
    uses: 0,
    star: 0,
    shield: 0,
    stunned: 0,
    cooldown: 0,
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
  const counting = world.round.phase === 'countdown';
  if (counting) countDown(world);
  else world.sawTicks++;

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
      case 'alive': {
        if (counting) {
          // Frozen until Go (3.1). The spawn protection runs out meanwhile: nobody can move anyway.
          if (p.invulnerable > 0) p.invulnerable--;
          break;
        }
        // Stunned by a POW: no moving, no jumping (5.2).
        const input = p.stunned > 0 ? none : (inputs[p.slot] ?? none);
        stepBody(world.level, p.body, input);
        if (p.body.jumped) world.events.push({ type: 'jump', slot: p.slot });
        if (p.body.spin === DOUBLE_JUMP_SPIN) world.events.push({ type: 'doubleJump', slot: p.slot });
        if (p.body.trampoline) world.events.push({ type: 'trampoline', slot: p.slot, ...p.body.trampoline });
        if (p.invulnerable > 0) p.invulnerable--;
        if (p.star > 0) p.star--;
        if (p.shield > 0) p.shield--;
        if (p.stunned > 0) p.stunned--;
        if (p.cooldown > 0) p.cooldown--;
        if (p.body.bumped) hitBox(world, p, p.body.bumped);
        if (input.actionPressed) useItem(world, p);
        if (isOutOfArena(world.level, p.body)) kill(world, p, null, 'fall');
        else touchHazards(world, p);
        break;
      }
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

  if (counting) return;
  updatePlatforms(world);
  updateBoxes(world);
  updateItems(world);
  updateProjectiles(world);
  touchPlayers(world, inputs);
  updateRound(world);
}

/** "3, 2, 1" a second apart, then "Go!" and the round starts. */
function countDown(world: World): void {
  const round = world.round;
  if (round.countdown % SECOND === 0 && round.countdown > 0) world.events.push({ type: 'countdown', n: round.countdown / SECOND });
  round.countdown--;
  if (round.countdown <= 0) {
    round.phase = 'playing';
    world.events.push({ type: 'countdown', n: 0 });
  }
}

// --- Hazards and falling platforms (7.1) -------------------------------------------------------

/** Spikes and saws kill, unless the player is protected (3.2); a shield bounces them away. */
function touchHazards(world: World, p: Player): void {
  const { level } = world;
  const b = p.body;
  let fromX: number | null = null;
  if (touchesSpikes(level, b.x, b.y, PHYSICS.width, PHYSICS.height)) fromX = b.x + PHYSICS.width / 2;
  else if (touchesSaw(level, world.sawTicks, b.x, b.y, PHYSICS.width, PHYSICS.height)) {
    // Bounce away from the saw that hit (with a shield).
    const cx = b.x + PHYSICS.width / 2;
    const saws = level.saws.map((saw) => sawAt(saw, world.sawTicks));
    saws.sort((s1, s2) => Math.abs(delta(cx, s1.x, ARENA_W, level.wrapX)) - Math.abs(delta(cx, s2.x, ARENA_W, level.wrapX)));
    fromX = saws[0]!.x;
  }
  if (fromX === null) return;
  const result = hurt(world, p, null, 'hazard', fromX);
  // A shield on spikes: bounce up and out, not along the spikes.
  if (result === 'blocked' && fromX === b.x + PHYSICS.width / 2) b.vy = -PHYSICS.jumpSpeed;
}

/** Falling platforms: stood on, they shake, drop after 0.5 s and come back 4 s later. */
function updatePlatforms(world: World): void {
  if (world.platforms.length === 0) return;
  const { level } = world;
  for (const p of playersOf(world)) {
    if (p.state !== 'alive' || !p.body.onGround) continue;
    const b = p.body;
    let row = Math.floor((b.y + PHYSICS.height + 1) / TILE);
    if (level.wrapY) row = mod(row, ROWS);
    for (let c = Math.floor(b.x / TILE); c <= Math.floor((b.x + PHYSICS.width - 1e-6) / TILE); c++) {
      const col = level.wrapX ? mod(c, COLS) : c;
      const platform = world.platforms.find((f) => f.col === col && f.row === row && f.state === 'idle');
      if (platform) {
        platform.state = 'shaking';
        platform.ticks = 0;
      }
    }
  }
  for (const f of world.platforms) {
    f.ticks++;
    if (f.state === 'shaking' && f.ticks >= HAZARDS.fallDelay) {
      f.state = 'gone';
      f.ticks = 0;
      setTile(level, f.col, f.row, Tile.Empty);
      world.events.push({ type: 'platformFalls', col: f.col, row: f.row });
    } else if (f.state === 'gone' && f.ticks >= HAZARDS.fallReturn) {
      f.state = 'idle';
      f.ticks = 0;
      setTile(level, f.col, f.row, Tile.Falling);
      world.events.push({ type: 'platformBack', col: f.col, row: f.row });
    }
  }
}

// --- Item boxes and power-ups (5) ---------------------------------------------------------------

function setTile(level: Level, col: number, row: number, tile: Tile): void {
  level.tiles[row * COLS + col] = tile;
}

/** A head hit a tile from below: if it's an item box, the box breaks open (5.1). */
function hitBox(world: World, p: Player, cell: { col: number; row: number }): void {
  const box = world.boxes.find((b) => b.col === cell.col && b.row === cell.row && b.state === 'idle');
  if (!box) return;
  box.state = 'hit';
  box.ticks = 0;
  world.events.push({ type: 'boxHit', slot: p.slot, col: box.col, row: box.row });
}

function updateBoxes(world: World): void {
  for (const box of world.boxes) {
    box.ticks++;
    if (box.state === 'hit' && box.ticks >= ITEMS.boxHitTicks) {
      // Broken: the tile is open, and a random power-up pops out and slides away.
      box.state = 'broken';
      box.ticks = 0;
      setTile(world.level, box.col, box.row, Tile.Empty);
      const kind = pickPowerUp(world.random);
      const size = ITEMS.itemSize;
      world.items.push({
        id: world.nextId++,
        kind,
        x: box.col * TILE + (TILE - size) / 2,
        y: box.row * TILE + (TILE - size) / 2,
        vx: world.random() < 0.5 ? -ITEMS.itemSpeed : ITEMS.itemSpeed,
        vy: -ITEMS.itemPop,
        onGround: false,
        ticks: 0,
      });
      world.events.push({ type: 'boxBreak', col: box.col, row: box.row, item: kind });
    } else if (box.state === 'broken' && world.boxRespawnTicks !== null && box.ticks >= world.boxRespawnTicks) {
      // Back, but not on top of a player or a power-up.
      const x = box.col * TILE;
      const y = box.row * TILE;
      const blocked =
        playersOf(world).some((p) => p.state === 'alive' && touching(world, p.body.x, p.body.y, PHYSICS.width, PHYSICS.height, x, y, TILE, TILE)) ||
        world.items.some((i) => touching(world, i.x, i.y, ITEMS.itemSize, ITEMS.itemSize, x, y, TILE, TILE));
      if (blocked) continue;
      box.state = 'idle';
      box.ticks = 0;
      setTile(world.level, box.col, box.row, Tile.Box);
      world.events.push({ type: 'boxBack', col: box.col, row: box.row });
    }
  }
}

function updateItems(world: World): void {
  const size = ITEMS.itemSize;
  world.items = world.items.filter((item) => {
    item.ticks++;
    moveItem(world.level, item);
    if (item.ticks >= ITEMS.itemLifetime || isOutOfArena(world.level, { y: item.y })) return false;
    const taker = playersOf(world).find((p) => p.state === 'alive' && touching(world, p.body.x, p.body.y, PHYSICS.width, PHYSICS.height, item.x, item.y, size, size));
    if (!taker) return true;
    givePowerUp(world, taker, item.kind);
    world.events.push({ type: 'pickup', slot: taker.slot, kind: item.kind, x: item.x + size / 2, y: item.y + size / 2 });
    return false;
  });
}

/** Passive power-ups work right away; an active one replaces the stored one (5.2). */
export function givePowerUp(world: World, p: Player, kind: PowerUp): void {
  switch (kind) {
    case 'life':
      p.lives = Math.min(ITEMS.maxLives, p.lives + 1);
      break;
    case 'star':
      p.star = ITEMS.starTicks;
      break;
    case 'doubleJump':
      p.body.airJumps = 1;
      p.body.airJumpsLeft = 1;
      break;
    case 'shield':
      p.shield = ITEMS.shieldTicks;
      break;
    default:
      p.item = kind;
      p.uses = POWER_UPS[kind].uses;
  }
}

/** Action: fire, throw or POW (5.2). */
function useItem(world: World, p: Player): void {
  if (!p.item || p.cooldown > 0) return;
  const b = p.body;
  const dir = b.facingLeft ? -1 : 1;
  const cx = b.x + PHYSICS.width / 2;
  const kind = p.item;
  if (kind === 'fireball') {
    const size = ITEMS.fireballSize;
    addProjectile(world, p, kind, cx - size / 2 + dir * (PHYSICS.width / 2 + size / 2), b.y + 8, dir * ITEMS.fireballSpeed, 0);
  } else if (kind === 'spikedBall') {
    const size = ITEMS.ballSize;
    addProjectile(world, p, kind, cx - size / 2, b.y - size, dir * ITEMS.ballThrowX + b.vx / 2, -ITEMS.ballThrowY);
  } else {
    // POW: everyone else standing on the ground is stunned. Players in the air are safe.
    for (const o of playersOf(world)) {
      if (o === p || o.state !== 'alive' || !o.body.onGround || o.star > 0) continue;
      o.stunned = ITEMS.stunTicks;
      world.events.push({ type: 'stun', slot: o.slot, by: p.slot });
    }
  }
  p.uses--;
  if (p.uses <= 0) p.item = null;
  p.cooldown = ITEMS.fireCooldown;
  world.events.push({ type: 'use', slot: p.slot, kind });
}

function addProjectile(world: World, owner: Player, kind: Projectile['kind'], x: number, y: number, vx: number, vy: number): void {
  world.projectiles.push({ id: world.nextId++, kind, owner: owner.slot, x, y, vx, vy, onGround: false, ticks: 0, rolled: 0 });
}

function updateProjectiles(world: World): void {
  world.projectiles = world.projectiles.filter((shot) => {
    if (!moveProjectile(world.level, shot)) return false;
    const size = itemSize(shot.kind);
    for (const victim of playersOf(world)) {
      if (victim.slot === shot.owner || victim.state !== 'alive') continue;
      if (!touching(world, victim.body.x, victim.body.y, PHYSICS.width, PHYSICS.height, shot.x, shot.y, size, size)) continue;
      hurt(world, victim, world.players[shot.owner] ?? null, shot.kind, shot.x + size / 2);
      // A fireball is used up by whatever it hits; a spiked ball keeps rolling.
      if (shot.kind === 'fireball') return false;
    }
    return true;
  });
}

/**
 * Something deadly touched a player. Spawn protection and invincibility make them immune;
 * a shield takes the hit and bounces them away from it (5.2). Otherwise they die.
 */
function hurt(world: World, victim: Player, attacker: Player | null, cause: DeathCause, fromX: number): 'killed' | 'blocked' | 'immune' {
  if (victim.invulnerable > 0 || victim.star > 0) return 'immune';
  if (victim.shield > 0) {
    victim.shield = 0;
    victim.invulnerable = ITEMS.shieldGrace;
    const b = victim.body;
    const away = Math.sign(delta(fromX, b.x + PHYSICS.width / 2, ARENA_W, world.level.wrapX)) || (b.facingLeft ? 1 : -1);
    b.vx = away * ITEMS.shieldBounceX;
    b.vy = -ITEMS.shieldBounceY;
    b.onGround = false;
    b.jumping = false;
    world.events.push({ type: 'shieldBreak', slot: victim.slot });
    return 'blocked';
  }
  kill(world, victim, attacker, cause);
  return 'killed';
}

// --- Players touching each other (3.3) ---------------------------------------------------------

function touchPlayers(world: World, inputs: Input[]): void {
  const { level } = world;
  const W = PHYSICS.width;
  const H = PHYSICS.height;

  // Invincible players kill whoever they touch (5.2).
  for (const a of playersOf(world)) {
    if (a.star <= 0 || !isActive(a)) continue;
    for (const b of playersOf(world)) {
      if (b === a || b.star > 0 || !isActive(b) || !isActive(a) || !overlapping(world, a.body, b.body)) continue;
      hurt(world, b, a, 'star', a.body.x + W / 2);
    }
  }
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
    // A stomp on a stunned player is a normal stomp (5.2).
    const result = hurt(world, victim, stomper, 'stomp', stomper.body.x + W / 2);
    if (result === 'immune') world.events.push({ type: 'bounce', slot: stomper.slot });
    else if (result === 'killed') world.events.push({ type: 'stomp', killer: stomper.slot, victim: victim.slot });
  }

  // Everyone else who touches: from below, or from the side.
  const still = active.filter(isActive);
  for (let i = 0; i < still.length; i++) {
    for (let j = i + 1; j < still.length; j++) {
      const a = still[i]!.body;
      const b = still[j]!.body;
      // A stomp (or a stomp on a shield) already settled this pair for this update.
      if (stomps.get(still[i]!) === still[j] || stomps.get(still[j]!) === still[i]) continue;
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

/** Two boxes (top-left corner and size) overlap, across wrapping edges. */
export function touching(world: World, ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean {
  const { wrapX, wrapY } = world.level;
  const dx = delta(ax + aw / 2, bx + bw / 2, ARENA_W, wrapX);
  const dy = delta(ay + ah / 2, by + bh / 2, ARENA_H, wrapY);
  return Math.abs(dx) < (aw + bw) / 2 && Math.abs(dy) < (ah + bh) / 2;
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
  // Power-ups are lost on death (3.4).
  Object.assign(victim, { item: null, uses: 0, star: 0, shield: 0, stunned: 0, cooldown: 0 });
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
