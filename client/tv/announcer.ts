// The announcer (DESIGN.md 8.1): one line at a time, at most one more waiting behind it.
// The text always shows in the middle of the arena, even when there is no sound for it.

import { priority, type Announcement } from '../../shared/streaks.js';
import { ARENA_X, ARENA_Y } from './arena.js';
import type { Audio } from './audio.js';
import type { PixelFont } from './font.js';

/** How long a line stays on screen at least (seconds); countdown numbers exactly one second. */
const MIN_TEXT_S = 1.3;
const COUNTDOWN_S = 1;
const GO_S = 0.8;

interface Current {
  text: string;
  /** A smaller line under the text: who the streak belongs to. */
  sub: string;
  big: boolean;
  start: number;
  until: number;
}

const TEXT: Record<string, string> = {
  first_blood: 'FIRST BLOOD',
  double_kill: 'DOUBLE KILL',
  multi_kill: 'MULTI KILL',
  ultra_kill: 'ULTRA KILL',
  monster_kill: 'MONSTER KILL',
  killing_spree: 'KILLING SPREE',
  rampage: 'RAMPAGE',
  dominating: 'DOMINATING',
  unstoppable: 'UNSTOPPABLE',
  godlike: 'GODLIKE',
  countdown_3: '3',
  countdown_2: '2',
  countdown_1: '1',
  go: 'GO!',
};

export class Announcer {
  /** Announcer setting off (3.7): the text still shows (8.1), without the voice. */
  muted = false;
  private current: Current | null = null;
  private queued: Announcement | null = null;

  /** name(slot) gives the name to show for a player. */
  constructor(
    private readonly audio: Audio,
    private readonly name: (slot: number) => string,
  ) {}

  add(list: Announcement[]): void {
    for (const a of list) {
      const countdown = a.event === 'go' || a.event.startsWith('countdown_');
      if (countdown || !this.current) {
        // The countdown keeps its beat: it never waits.
        if (countdown) this.queued = null;
        this.start(a);
      } else if (!this.queued || priority(a.event) > priority(this.queued.event)) {
        this.queued = a;
      }
    }
  }

  /** Call every frame (time in seconds). */
  update(now: number): void {
    if (this.current && now >= this.current.until) {
      this.current = null;
      if (this.queued) {
        const next = this.queued;
        this.queued = null;
        this.start(next, now);
      }
    }
  }

  reset(): void {
    this.current = null;
    this.queued = null;
  }

  draw(ctx: CanvasRenderingContext2D, font: PixelFont, now: number): void {
    const c = this.current;
    if (!c) return;
    const cx = ARENA_X + 320;
    // Pops in: one size bigger for the first tenth of a second.
    const pop = now - c.start < 0.1 ? 1 : 0;
    if (c.big) {
      font.draw(ctx, c.text, cx, ARENA_Y + 190 - pop * 10, { scale: 8 + pop * 2, align: 'center', shadow: true });
    } else {
      font.draw(ctx, c.text, cx, ARENA_Y + 120 - pop * 5, { scale: 3 + pop, align: 'center', shadow: true });
      if (c.sub) font.draw(ctx, c.sub, cx, ARENA_Y + 156, { scale: 2, align: 'center', shadow: true });
    }
  }

  private start(a: Announcement, now = performance.now() / 1000): void {
    const length = this.audio.announce(a.event, !this.muted) ?? 0;
    const countdown = a.event.startsWith('countdown_');
    const big = countdown || a.event === 'go';
    let text = TEXT[a.event] ?? '';
    let sub = a.slot !== null && !big ? this.name(a.slot) : '';
    if (a.event === 'round_win' && a.slot !== null) {
      text = `${this.name(a.slot)} WINS THE ROUND`;
      sub = '';
    } else if (a.event === 'match_win' && a.slot !== null) {
      text = `${this.name(a.slot)} WINS!`;
      sub = '';
    }
    const shown = countdown ? COUNTDOWN_S : a.event === 'go' ? GO_S : Math.max(MIN_TEXT_S, length);
    this.current = { text, sub, big, start: now, until: now + shown };
  }
}
