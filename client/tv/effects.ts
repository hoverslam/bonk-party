// Short-lived visual effects driven by game events (DESIGN.md 3.6): the screen crunch and "+1" pop-ups.

import type { World } from '../../shared/game.js';
import { PHYSICS } from '../../shared/physics.js';

/** The crunch lasts about 150 ms. */
const CRUNCH_UPDATES = 9;
/** "+1" rises for 0.8 s. */
const POPUP_UPDATES = 48;

export interface Popup {
  x: number;
  y: number;
  age: number;
}

export class Effects {
  /** Host setting (3.7); on by default. */
  crunchEnabled = true;
  crunch = 0;
  popups: Popup[] = [];

  /** Call after every world update. */
  update(world: World): void {
    if (this.crunch > 0) this.crunch--;
    for (const p of this.popups) p.age++;
    this.popups = this.popups.filter((p) => p.age < POPUP_UPDATES);

    for (const e of world.events) {
      if (e.type === 'death' && e.cause !== 'fall' && this.crunchEnabled) this.crunch = CRUNCH_UPDATES;
      if (e.type === 'stomp') {
        const killer = world.players[e.killer];
        if (killer) this.popups.push({ x: killer.body.x + PHYSICS.width / 2, y: killer.body.y - 8, age: 0 });
      }
    }
  }

  /** 1 at the start of a crunch, falling to 0. */
  crunchAmount(): number {
    return this.crunch / CRUNCH_UPDATES;
  }

  reset(): void {
    this.crunch = 0;
    this.popups = [];
  }
}

export const POPUP_LIFETIME = POPUP_UPDATES;
