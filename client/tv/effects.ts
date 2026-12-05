// Short-lived visual effects driven by game events (DESIGN.md 3.6, 5): the screen crunch, "+1" and
// power-up pop-ups, box debris, the pickup sparkle and the POW quake.

import type { World } from '../../shared/game.js';
import { ITEMS, POWER_UPS } from '../../shared/items.js';
import { TILE } from '../../shared/level.js';
import { PHYSICS } from '../../shared/physics.js';

/** The crunch lasts about 150 ms. */
const CRUNCH_UPDATES = 9;
/** The POW shockwave shakes the arena a little longer. */
const QUAKE_UPDATES = 24;
const POPUP_UPDATES = 48;
const CALLOUT_UPDATES = 70;
const SPARKLE_UPDATES = 18; // Collected: 6 frames at 20 fps
const DEBRIS_UPDATES = 40;
const RING_UPDATES = 12;

export interface Popup {
  x: number;
  y: number;
  text: string;
  age: number;
  life: number;
}

export interface Debris {
  /** Frame of the Break sheet: each frame is one piece of the box. */
  frame: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
}

export interface Spot {
  x: number;
  y: number;
  age: number;
}

export class Effects {
  /** Host setting (3.7); on by default. */
  crunchEnabled = true;
  crunch = 0;
  quake = 0;
  popups: Popup[] = [];
  debris: Debris[] = [];
  /** Pickup sparkles, and shield pops (a ring). */
  sparkles: Spot[] = [];
  rings: Spot[] = [];

  /** Call after every world update. */
  update(world: World): void {
    if (this.crunch > 0) this.crunch--;
    if (this.quake > 0) this.quake--;
    for (const list of [this.popups, this.sparkles, this.rings]) for (const p of list) p.age++;
    this.popups = this.popups.filter((p) => p.age < p.life);
    this.sparkles = this.sparkles.filter((s) => s.age < SPARKLE_UPDATES);
    this.rings = this.rings.filter((r) => r.age < RING_UPDATES);
    for (const d of this.debris) {
      d.age++;
      d.vy += PHYSICS.gravity;
      d.x += d.vx;
      d.y += d.vy;
    }
    this.debris = this.debris.filter((d) => d.age < DEBRIS_UPDATES);

    const above = (slot: number) => {
      const p = world.players[slot];
      return p ? { x: p.body.x + PHYSICS.width / 2, y: p.body.y - 8 } : null;
    };
    for (const e of world.events) {
      switch (e.type) {
        case 'death': {
          if (e.cause !== 'fall' && this.crunchEnabled) this.crunch = CRUNCH_UPDATES;
          // Kills by power-ups count the same as stomps (5.2).
          const at = e.killer !== null ? above(e.killer) : null;
          if (at) this.popups.push({ ...at, text: '+1', age: 0, life: POPUP_UPDATES });
          break;
        }
        case 'pickup': {
          this.sparkles.push({ x: e.x, y: e.y, age: 0 });
          const at = above(e.slot);
          if (at) this.popups.push({ x: at.x, y: at.y - 10, text: POWER_UPS[e.kind].callout, age: 0, life: CALLOUT_UPDATES });
          break;
        }
        case 'boxBreak':
          // The four pieces of the box fly apart.
          for (let i = 0; i < 4; i++) {
            this.debris.push({
              frame: i,
              x: e.col * TILE + 2,
              y: e.row * TILE + 4,
              vx: (i % 2 === 0 ? -1 : 1) * (1 + (i >> 1)),
              vy: -4 + (i >> 1),
              age: 0,
            });
          }
          break;
        case 'use':
          if (e.kind === 'pow') this.quake = QUAKE_UPDATES;
          break;
        case 'shieldBreak': {
          const p = world.players[e.slot];
          if (p) this.rings.push({ x: p.body.x + PHYSICS.width / 2, y: p.body.y + PHYSICS.height / 2, age: 0 });
          break;
        }
      }
    }
  }

  /** 1 at the start of a crunch, falling to 0. */
  crunchAmount(): number {
    return this.crunch / CRUNCH_UPDATES;
  }

  quakeAmount(): number {
    return this.quake / QUAKE_UPDATES;
  }

  reset(): void {
    this.crunch = 0;
    this.quake = 0;
    this.popups = [];
    this.debris = [];
    this.sparkles = [];
    this.rings = [];
  }
}

export const SPARKLE_LIFETIME = SPARKLE_UPDATES;
export const RING_LIFETIME = RING_UPDATES;
export const ITEM_BLINK_FROM = ITEMS.itemLifetime - ITEMS.itemBlink;
