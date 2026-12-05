// HUD side panels (DESIGN.md 11.2) and the round results (3.1, 11.3).
// Panels: P1 top left, P2 top right, P3 bottom left, P4 bottom right. Content keeps the 5% overscan margin.

import type { World } from '../../shared/game.js';
import type { PowerUp } from '../../shared/items.js';
import { SLOT_COLORS } from '../common/slots.js';
import { ARENA_X, ARENA_Y, type Sprites } from './arena.js';

const PANEL = {
  x: [48, 804], // left edges of the content (overscan: 48 px)
  y: [30, 278],
  w: 108,
  h: 232,
};

/** Lives are small copies of the character: the body part of its first idle frame. */
const ICON = { sx: 4, sy: 4, w: 24, h: 28, pitchX: 27, pitchY: 30, perRow: 4 };

export function drawHud(ctx: CanvasRenderingContext2D, sprites: Sprites, world: World, names: string[]): void {
  const { font } = sprites;
  for (let slot = 0; slot < 4; slot++) {
    const x = PANEL.x[slot % 2]!;
    const y = PANEL.y[slot >> 1]!;
    const p = world.players[slot];
    if (!p) continue;
    const color = SLOT_COLORS[slot]!;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(x - 4, y, PANEL.w + 8, PANEL.h);
    ctx.fillStyle = color;
    ctx.fillRect(x - 4, y, PANEL.w + 8, 16);
    font.draw(ctx, `P${slot + 1} ${names[slot] ?? ''}`, x, y + 3, { shadow: true });

    const out = p.lives === 0;
    const idle = sprites.characters[slot]!.idle.image;
    ctx.globalAlpha = out ? 0.3 : 1;
    for (let i = 0; i < p.lives; i++) {
      const ix = x + (i % ICON.perRow) * ICON.pitchX;
      const iy = y + 22 + Math.floor(i / ICON.perRow) * ICON.pitchY;
      ctx.drawImage(idle, ICON.sx, ICON.sy, ICON.w, ICON.h, ix, iy, ICON.w, ICON.h);
    }
    ctx.globalAlpha = 1;

    if (out) font.draw(ctx, 'OUT', x + PANEL.w / 2, y + 40, { scale: 3, align: 'center', shadow: true });
    font.draw(ctx, `KILLS ${p.kills}`, x, y + 122, { shadow: true });

    // The stored power-up with its uses left, then the passive ones that are running (5.2).
    if (p.item) {
      sprites.powerUps[p.item].draw(ctx, 0, x - 4, y + 134);
      if (p.uses > 1) font.draw(ctx, `X${p.uses}`, x + 28, y + 145, { shadow: true });
    }
    const passive: PowerUp[] = [];
    if (p.star > 0) passive.push('star');
    if (p.shield > 0) passive.push('shield');
    if (p.state === 'alive' && p.body.airJumps > 0) passive.push('doubleJump');
    passive.forEach((kind, i) => sprites.powerUps[kind].draw(ctx, 0, x - 4 + i * 30, y + 168));
  }
}

/** Results over the dimmed arena: winner, then kills, deaths and best streak per player. */
export function drawResults(ctx: CanvasRenderingContext2D, sprites: Sprites, world: World, names: string[]): void {
  const { font } = sprites;
  const cx = ARENA_X + 320;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.fillRect(ARENA_X, ARENA_Y, 640, 480);

  const winner = world.round.winner;
  // Bots are all called CPU: the winner's slot tells them apart.
  const name = winner === null ? '' : names[winner] === 'CPU' ? `P${winner + 1} CPU` : names[winner];
  const title = winner === null ? 'DRAW!' : `${name} WINS THE ROUND`;
  font.draw(ctx, title, cx, ARENA_Y + 90, { scale: 3, align: 'center', shadow: true });

  const cols = { name: ARENA_X + 70, kills: ARENA_X + 340, deaths: ARENA_X + 440, streak: ARENA_X + 560 };
  let y = ARENA_Y + 180;
  font.draw(ctx, 'KILLS', cols.kills, y, { scale: 2, align: 'center' });
  font.draw(ctx, 'DEATHS', cols.deaths, y, { scale: 2, align: 'center' });
  font.draw(ctx, 'STREAK', cols.streak, y, { scale: 2, align: 'center' });
  y += 36;
  for (const p of world.players) {
    if (!p) continue;
    sprites.characters[p.slot]!.idle.draw(ctx, 0, cols.name - 38, y - 10);
    font.draw(ctx, names[p.slot] ?? '', cols.name, y, { scale: 2, shadow: true });
    font.draw(ctx, String(p.kills), cols.kills, y, { scale: 2, align: 'center', shadow: true });
    font.draw(ctx, String(p.deaths), cols.deaths, y, { scale: 2, align: 'center', shadow: true });
    font.draw(ctx, String(p.bestStreak), cols.streak, y, { scale: 2, align: 'center', shadow: true });
    y += 44;
  }
}
