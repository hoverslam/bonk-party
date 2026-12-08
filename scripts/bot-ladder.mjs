// CPU against CPU, to check that each difficulty is a step up from the one below (DESIGN.md 6).
// Build first (npm run build), then:  node scripts/bot-ladder.mjs [rounds per level, default 4]
//
// Ladder: a bot of each difficulty against one of the next, on every level: rounds won, and the share of knockouts
// (the better measure: a round is often won 5 to 4). Even steps between the difficulties are the goal.

import { readFileSync, readdirSync } from 'node:fs';
import { Bots } from '../dist/shared/bots.js';
import { addPlayer, createWorld, stepWorld } from '../dist/shared/game.js';
import { parseLevel } from '../dist/shared/level.js';
import { SETTING_CHOICES } from '../dist/shared/protocol.js';

const ROUNDS = Number(process.argv[2] ?? 4);
const MAX_UPDATES = 300 * 60;
const LEVELS = readdirSync('assets/levels')
  .filter((f) => /^level\d+\.json$/.test(f))
  .sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)))
  .map((f) => parseLevel(JSON.parse(readFileSync(`assets/levels/${f}`, 'utf8'))));
const DIFFICULTIES = SETTING_CHOICES.difficulty;

function seeded(seed) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

/** Plays one round; teams: [difficulty, slots][]. Returns the world at the end. */
function play(level, teams, seed) {
  const world = createWorld(level, { random: seeded(seed) });
  const bots = teams.map(([difficulty, slots], i) => {
    for (const slot of slots) addPlayer(world, slot);
    return new Bots(level, slots, difficulty, seeded(seed * 31 + i));
  });
  const idle = { held: 0, jumpPressed: false };
  for (let t = 0; t < MAX_UPDATES && world.round.phase !== 'over'; t++) {
    const inputs = [idle, idle, idle, idle];
    for (const b of bots) b.update(world, inputs);
    stepWorld(world, inputs);
  }
  return world;
}

const pct = (n, of) => `${Math.round((100 * n) / of)}%`.padStart(4);

console.log(`Ladder: 1 against 1, ${ROUNDS} rounds on each of ${LEVELS.length} levels`);
for (let d = 0; d + 1 < DIFFICULTIES.length; d++) {
  const [weak, strong] = [DIFFICULTIES[d], DIFFICULTIES[d + 1]];
  let wins = 0;
  let games = 0;
  const knockouts = { [weak]: 0, [strong]: 0 };
  for (const [l, level] of LEVELS.entries()) {
    for (let r = 0; r < ROUNDS; r++) {
      // Swap sides every round, so nobody always gets the same spawn points.
      const [w, s] = r % 2 ? [0, 1] : [1, 0];
      const world = play(level, [[weak, [w]], [strong, [s]]], 1000 * d + 100 * l + r + 1);
      games++;
      if (world.round.winner === s) wins++;
      knockouts[weak] += world.players[w].kills;
      knockouts[strong] += world.players[s].kills;
    }
  }
  const share = knockouts[strong] / (knockouts[strong] + knockouts[weak]);
  console.log(`  ${strong.padEnd(6)} against ${weak.padEnd(6)} wins ${pct(wins, games)} of the rounds, gets ${pct(share, 1)} of the knockouts`);
}

