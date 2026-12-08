// HUD side panels (DESIGN.md 11.2), the round and match results (3.1, 11.3) and the pause screen.
// Panels: P1 top left, P2 top right, P3 bottom left, P4 bottom right. Content keeps the 5% overscan margin.

import type { World } from '../../shared/game.js';
import type { PowerUp } from '../../shared/items.js';
import { SLOT_COLORS } from '../common/slots.js';
import { ARENA_H, ARENA_W } from '../../shared/level.js';
import { ARENA_X, ARENA_Y, type Sprites } from './arena.js';
import type { Flake } from './effects.js';
import type { Sheet } from './assets.js';
import { THEME, drawDiamond, drawPanel, lineStyle, rgba } from './theme.js';

// The panels sit 8 px clear of the arena (144 to 816), so their content starts 4 px inside the 48 px
// overscan margin. Top and bottom they line up with the arena's frame, which is drawn 1 px outside
// the arena: from y 29 to 511.
const PANEL = {
  x: [44, 828], // left edges of the content; the border is 4 px further out
  y: [ARENA_Y - 1, 278],
  w: 88, // "P1" and an 8-letter name take 82 px
  h: 233,
};

/** Lives are diamonds, 5 to a row: filled for the lives left, outlined for the ones lost (11.6). */
const PIPS = { perRow: 5, pitch: 12, y: 92, rowH: 12 };

/** wins: round wins per slot in this match. */
export function drawHud(ctx: CanvasRenderingContext2D, sprites: Sprites, world: World, names: string[], wins: number[]): void {
  const { font } = sprites;
  for (let slot = 0; slot < 4; slot++) {
    const x = PANEL.x[slot % 2]!;
    const y = PANEL.y[slot >> 1]!;
    const p = world.players[slot];
    if (!p) continue;
    const color = SLOT_COLORS[slot]!;
    const out = p.lives === 0;

    // A dark panel with a glowing border in the player's color; dashed and dim once they're out.
    drawPanel(ctx, x - 4, y, PANEL.w + 8, PANEL.h, out ? null : color);
    font.draw(ctx, `P${slot + 1}`, x + 2, y + 7, { color });
    font.draw(ctx, names[slot] ?? '', x + PANEL.w - 2, y + 7, { color, align: 'right' });

    ctx.globalAlpha = out ? 0.25 : 1;
    sprites.characters[slot]!.idle.draw(ctx, 0, x + PANEL.w / 2 - 32, y + 20, 2);
    ctx.globalAlpha = 1;
    if (out) font.draw(ctx, 'OUT', x + PANEL.w / 2, y + 40, { scale: 3, align: 'center', color: THEME.muted });

    // Diamonds for the lives: as many as the round started with, or more after an extra life.
    const total = Math.max(world.lives, p.lives);
    for (let i = 0; i < total; i++) {
      const row = Math.floor(i / PIPS.perRow);
      const inRow = Math.min(PIPS.perRow, total - row * PIPS.perRow);
      const cx = x + PANEL.w / 2 - ((inRow - 1) * PIPS.pitch) / 2 + (i % PIPS.perRow) * PIPS.pitch;
      drawDiamond(ctx, Math.round(cx), y + PIPS.y + row * PIPS.rowH, i < p.lives ? color : THEME.lineDim, i < p.lives);
    }

    font.draw(ctx, 'KILLS', x + 2, y + 122, { color: THEME.muted });
    font.draw(ctx, String(p.kills), x + PANEL.w - 2, y + 122, { align: 'right', color: THEME.text });
    font.draw(ctx, 'WINS', x + 2, y + 136, { color: THEME.muted });
    font.draw(ctx, String(wins[slot] ?? 0), x + PANEL.w - 2, y + 136, { align: 'right' });

    // The stored power-up with its uses left, then the passive ones that are running (5.2).
    if (p.item) {
      sprites.powerUps[p.item].draw(ctx, 0, x - 2, y + 148);
      if (p.uses > 1) font.draw(ctx, `X${p.uses}`, x + 30, y + 159, { color: THEME.muted });
    }
    const passive: PowerUp[] = [];
    if (p.star > 0) passive.push('star');
    if (p.shield > 0) passive.push('shield');
    if (p.state === 'alive' && p.body.airJumps > 0) passive.push('doubleJump');
    passive.forEach((kind, i) => sprites.powerUps[kind].draw(ctx, 0, x - 2 + i * 30, y + 184));
  }
}

/** Bots are all called CPU: their slot tells them apart. */
function nameOf(names: string[], slot: number): string {
  return names[slot] === 'CPU' ? `P${slot + 1} CPU` : (names[slot] ?? '');
}

function dim(ctx: CanvasRenderingContext2D, alpha: number): void {
  ctx.fillStyle = rgba(THEME.void, alpha);
  ctx.fillRect(ARENA_X, ARENA_Y, ARENA_W, ARENA_H);
}

/** A results table: a character and name per row, then one column per value. */
function drawTable(ctx: CanvasRenderingContext2D, sprites: Sprites, names: string[], top: number, columns: { title: string; values: (number | null)[] }[]): void {
  const { font } = sprites;
  const nameX = ARENA_X + 70;
  // Columns 110 px apart from the right (the longest titles are 6 letters: 96 px at scale 2).
  const colX = (i: number) => ARENA_X + ARENA_W - 70 - (columns.length - 1 - i) * 110;
  let y = top;
  columns.forEach((c, i) => font.draw(ctx, c.title, colX(i), y, { scale: 2, align: 'center', color: THEME.accent }));
  y += 36;
  for (let slot = 0; slot < 4; slot++) {
    if (columns[0]!.values[slot] === null) continue;
    sprites.characters[slot]!.idle.draw(ctx, 0, nameX - 38, y - 10);
    font.draw(ctx, names[slot] ?? '', nameX, y, { scale: 2, color: SLOT_COLORS[slot] });
    columns.forEach((c, i) => font.draw(ctx, String(c.values[slot]), colX(i), y, { scale: 2, align: 'center', color: THEME.text }));
    y += 44;
  }
}

/** Round results over the dimmed arena: winner, then round wins, kills, deaths and best streak per player. */
export function drawResults(ctx: CanvasRenderingContext2D, sprites: Sprites, world: World, names: string[], wins: number[], roundsToWin: number): void {
  const { font } = sprites;
  const cx = ARENA_X + ARENA_W / 2;
  dim(ctx, 0.65);
  const winner = world.round.winner;
  const title = winner === null ? 'DRAW!' : `${nameOf(names, winner)} WINS THE ROUND`;
  font.draw(ctx, title, cx, ARENA_Y + 80, { scale: 3, align: 'center', ...lineStyle(winner === null ? null : (SLOT_COLORS[winner] ?? null)) });
  font.draw(ctx, `FIRST TO ${roundsToWin} ${roundsToWin === 1 ? 'WIN' : 'WINS'}`, cx, ARENA_Y + 120, { scale: 2, align: 'center', color: THEME.muted });
  const of = (value: (p: NonNullable<World['players'][number]>) => number) => world.players.map((p) => (p ? value(p) : null));
  drawTable(ctx, sprites, names, ARENA_Y + 180, [
    { title: 'WINS', values: of((p) => wins[p.slot] ?? 0) },
    { title: 'KILLS', values: of((p) => p.kills) },
    { title: 'DEATHS', values: of((p) => p.deaths) },
    { title: 'STREAK', values: of((p) => p.bestStreak) },
  ]);
}

export interface MatchView {
  /** null: nobody won (ended early on a tie). */
  winner: number | null;
  /** Per slot, null for slots that never played in the match. */
  wins: (number | null)[];
  kills: number[];
  deaths: number[];
}

/** Match results (3.1): the overall winner and the totals, with confetti over everything. */
export function drawMatchResults(ctx: CanvasRenderingContext2D, sprites: Sprites, confetti: Sheet, flakes: Flake[], names: string[], view: MatchView, time: number): void {
  const { font } = sprites;
  const cx = ARENA_X + ARENA_W / 2;
  dim(ctx, 0.75);
  if (view.winner !== null) {
    const pop = 1 + Math.round(Math.max(0, Math.sin(time * 4)));
    sprites.characters[view.winner]!.run.draw(ctx, time * 20, cx - 48, ARENA_Y + 20 - pop * 2, 3);
    font.draw(ctx, `${nameOf(names, view.winner)} WINS!`, cx, ARENA_Y + 130, { scale: 4, align: 'center', ...lineStyle(SLOT_COLORS[view.winner] ?? null) });
  } else {
    font.draw(ctx, 'MATCH OVER', cx, ARENA_Y + 110, { scale: 4, align: 'center', split: true, glow: THEME.accent });
  }
  drawTable(ctx, sprites, names, ARENA_Y + 200, [
    { title: 'WINS', values: view.wins },
    { title: 'KILLS', values: view.wins.map((w, slot) => (w === null ? null : (view.kills[slot] ?? 0))) },
    { title: 'DEATHS', values: view.wins.map((w, slot) => (w === null ? null : (view.deaths[slot] ?? 0))) },
  ]);
  // Confetti: small flakes cut from the six colors of the sheet, fluttering (11.1).
  for (const f of flakes) {
    const h = 2 + Math.round(Math.abs(Math.sin(f.spin)) * 4);
    ctx.drawImage(confetti.image, f.color * confetti.w + 4, 4, 4, 4, Math.round(f.x), Math.round(f.y), 4, h);
  }
}

/** Paused (3.1, 11.3): the arena dimmed, and who can do what. */
export function drawPaused(ctx: CanvasRenderingContext2D, sprites: Sprites): void {
  const { font } = sprites;
  const cx = ARENA_X + ARENA_W / 2;
  dim(ctx, 0.6);
  font.draw(ctx, 'PAUSED', cx, ARENA_Y + 180, { scale: 6, align: 'center', split: true, glow: THEME.accent });
  font.draw(ctx, 'HOST: RESUME OR END MATCH', cx, ARENA_Y + 270, { scale: 2, align: 'center', color: THEME.muted });
}
