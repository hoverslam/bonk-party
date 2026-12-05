// Kill streaks and announcer events (DESIGN.md 8.1): multi-kills, sprees, first blood, the countdown
// and the round winner. Works from the game's events, so it can be tested alone.

import type { World } from './game.js';
import { SLOT_COUNT } from './protocol.js';

export type AnnouncerEvent =
  | 'first_blood'
  | 'double_kill'
  | 'multi_kill'
  | 'ultra_kill'
  | 'monster_kill'
  | 'killing_spree'
  | 'rampage'
  | 'dominating'
  | 'unstoppable'
  | 'godlike'
  | 'countdown_3'
  | 'countdown_2'
  | 'countdown_1'
  | 'go'
  | 'round_win'
  | 'match_win';

export interface StreakRule {
  count: number;
  event: AnnouncerEvent;
  /** Also for every count above (the last step: "5 or more"). */
  orMore?: boolean;
}

/** assets/announcer/streaks.json */
export interface StreakConfig {
  /** A kill within this many seconds of the previous one continues a multi-kill. */
  multiKillSeconds: number;
  multiKill: StreakRule[];
  spree: StreakRule[];
}

export const DEFAULT_STREAKS: StreakConfig = {
  multiKillSeconds: 4,
  multiKill: [
    { count: 2, event: 'double_kill' },
    { count: 3, event: 'multi_kill' },
    { count: 4, event: 'ultra_kill' },
    { count: 5, event: 'monster_kill', orMore: true },
  ],
  spree: [
    { count: 3, event: 'killing_spree' },
    { count: 5, event: 'rampage' },
    { count: 7, event: 'dominating' },
    { count: 9, event: 'unstoppable' },
    { count: 11, event: 'godlike', orMore: true },
  ],
};

export interface Announcement {
  event: AnnouncerEvent;
  /** Who it is about: the killer or the round winner. */
  slot: number | null;
}

/**
 * Which announcement wins when several come at once (higher first): the countdown, the winner,
 * then multi-kills, sprees and first blood (8.1).
 */
export const PRIORITY: AnnouncerEvent[] = [
  'go',
  'countdown_1',
  'countdown_2',
  'countdown_3',
  'match_win',
  'round_win',
  'monster_kill',
  'ultra_kill',
  'multi_kill',
  'double_kill',
  'godlike',
  'unstoppable',
  'dominating',
  'rampage',
  'killing_spree',
  'first_blood',
];

export function priority(event: AnnouncerEvent): number {
  return PRIORITY.length - PRIORITY.indexOf(event);
}

const UPDATES_PER_SECOND = 60;

function match(rules: StreakRule[], count: number): AnnouncerEvent | null {
  for (const r of rules) if (r.count === count || (r.orMore && count >= r.count)) return r.event;
  return null;
}

/** Follows the kills of one round and says what to announce. */
export class Streaks {
  private spree = new Array<number>(SLOT_COUNT).fill(0);
  private multi = new Array<number>(SLOT_COUNT).fill(0);
  private lastKill = new Array<number>(SLOT_COUNT).fill(-Infinity);
  private firstBlood = false;

  constructor(private readonly config: StreakConfig = DEFAULT_STREAKS) {}

  /** Call after every world update with its events. */
  update(world: World): Announcement[] {
    const out: Announcement[] = [];
    for (const e of world.events) {
      if (e.type === 'countdown') {
        const event = e.n === 0 ? 'go' : (`countdown_${e.n}` as AnnouncerEvent);
        if (e.n <= 3) out.push({ event, slot: null });
      } else if (e.type === 'roundOver') {
        if (e.winner !== null) out.push({ event: 'round_win', slot: e.winner });
      } else if (e.type === 'death') {
        // The victim's spree ends with the death, whoever or whatever caused it.
        this.spree[e.slot] = 0;
        if (e.killer === null) continue;

        const k = e.killer;
        const window = this.config.multiKillSeconds * UPDATES_PER_SECOND;
        this.multi[k] = world.tick - this.lastKill[k]! <= window ? this.multi[k]! + 1 : 1;
        this.lastKill[k] = world.tick;
        this.spree[k]!++;

        // One kill, one announcement: multi-kill first, then spree, then first blood (8.1).
        const event = match(this.config.multiKill, this.multi[k]!) ?? match(this.config.spree, this.spree[k]!) ?? (this.firstBlood ? null : 'first_blood');
        this.firstBlood = true;
        if (event) out.push({ event, slot: k });
      }
    }
    return out;
  }
}
