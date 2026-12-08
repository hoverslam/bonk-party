// Level files and tile queries (DESIGN.md 7.1).

export const TILE = 32;
export const COLS = 21; // odd, so there is a middle column
export const ROWS = 15;
export const ARENA_W = COLS * TILE; // 672
export const ARENA_H = ROWS * TILE; // 480

/** A level as stored in assets/levels/*.json. */
export interface LevelData {
  name: string;
  /** Folder name in assets/themes/: sets the ground and platforms and lists the backgrounds to pick from. */
  theme?: string;
  /** A background of the theme, or without a theme one of the sprite manifest's background tiles. */
  background: string;
  /** Ground and platform style. Without a theme they are needed; with one they change the theme's. */
  terrain?: string;
  platforms?: string;
  music: string;
  wrapX: boolean;
  wrapY: boolean;
  map: string[];
  /** Each saw's route: tile columns and rows, starting at its `*`; speed in pixels per update. */
  saws?: { path: [number, number][]; speed: number }[];
}

/**
 * A saw's route in arena pixels (tile centers). The saw goes round it as a loop: from the last point
 * straight back to the first, so a route like [9, 4, 15] on one row moves back and forth between 4 and 15.
 */
export interface SawPath {
  points: { x: number; y: number }[];
  speed: number;
  /** Length of the whole loop in pixels. */
  length: number;
}

export const Tile = {
  Empty: 0,
  Solid: 1, // #
  OneWay: 2, // =
  Box: 3, // ?
  Spikes: 4, // ^
  Trampoline: 5, // T
  Falling: 6, // F
} as const;
export type Tile = (typeof Tile)[keyof typeof Tile];

const TILE_CHARS: Record<string, Tile> = {
  '.': Tile.Empty,
  S: Tile.Empty,
  '*': Tile.Empty,
  '#': Tile.Solid,
  '=': Tile.OneWay,
  '?': Tile.Box,
  '^': Tile.Spikes,
  T: Tile.Trampoline,
  F: Tile.Falling,
};

export interface Level {
  data: LevelData;
  tiles: Tile[]; // row-major, COLS x ROWS
  /** Spawn points: tile column and row of each `S`. */
  spawns: { col: number; row: number }[];
  saws: SawPath[];
  wrapX: boolean;
  wrapY: boolean;
}

/** Checks a level file and builds the tile grid. Throws with a readable message if the file is wrong. */
export function parseLevel(data: LevelData): Level {
  const where = `Level "${data?.name ?? '?'}"`;
  if (!data || !Array.isArray(data.map)) throw new Error(`${where}: "map" is missing`);
  if (data.map.length !== ROWS) throw new Error(`${where}: map has ${data.map.length} rows, needs ${ROWS}`);
  const tiles: Tile[] = [];
  const spawns: Level['spawns'] = [];
  const sawStarts = new Set<string>();
  data.map.forEach((line, row) => {
    if (typeof line !== 'string' || line.length !== COLS) {
      throw new Error(`${where}: row ${row} has ${String(line?.length)} characters, needs ${COLS}`);
    }
    [...line].forEach((ch, col) => {
      const tile = TILE_CHARS[ch];
      if (tile === undefined) throw new Error(`${where}: unknown character "${ch}" at column ${col}, row ${row}`);
      tiles.push(tile);
      if (ch === 'S') spawns.push({ col, row });
      if (ch === '*') sawStarts.add(`${col},${row}`);
    });
  });
  if (spawns.length === 0) throw new Error(`${where}: no spawn points (S)`);
  const saws = parseSaws(where, data.saws ?? [], sawStarts);
  return { data, tiles, spawns, saws, wrapX: !!data.wrapX, wrapY: !!data.wrapY };
}

/** Every `*` in the map needs a saw whose route starts there, and every saw starts at a `*`. */
function parseSaws(where: string, saws: NonNullable<LevelData['saws']>, starts: Set<string>): SawPath[] {
  if (!Array.isArray(saws)) throw new Error(`${where}: "saws" must be a list`);
  const used = new Set<string>();
  const paths = saws.map((saw, i) => {
    const name = `${where}: saw ${i + 1}`;
    if (!saw || !Array.isArray(saw.path) || saw.path.length < 2) throw new Error(`${name} needs a path of at least 2 points`);
    if (typeof saw.speed !== 'number' || !(saw.speed > 0) || saw.speed > TILE / 2) throw new Error(`${name} needs a speed between 0 and ${TILE / 2}`);
    const points = saw.path.map((point) => {
      const [col, row] = Array.isArray(point) ? point : [];
      if (!Number.isInteger(col) || !Number.isInteger(row) || col! < 0 || col! >= COLS || row! < 0 || row! >= ROWS) {
        throw new Error(`${name}: path point ${JSON.stringify(point)} is not a tile [column, row] of the map`);
      }
      return { x: col! * TILE + TILE / 2, y: row! * TILE + TILE / 2 };
    });
    const start = `${saw.path[0]![0]},${saw.path[0]![1]}`;
    if (!starts.has(start)) throw new Error(`${name} starts at [${start}], where the map has no *`);
    used.add(start);
    let length = 0;
    points.forEach((p, k) => {
      const next = points[(k + 1) % points.length]!;
      length += Math.hypot(next.x - p.x, next.y - p.y);
    });
    return { points, speed: saw.speed, length };
  });
  for (const start of starts) if (!used.has(start)) throw new Error(`${where}: the * at [${start}] has no saw in "saws"`);
  return paths;
}

/**
 * The tile at a column and row. Outside the map, wrapping levels repeat the map;
 * otherwise the sides are walls and above and below are empty.
 */
export function tileAt(level: Level, col: number, row: number): Tile {
  if (level.wrapX) col = mod(col, COLS);
  else if (col < 0 || col >= COLS) return Tile.Solid;
  if (level.wrapY) row = mod(row, ROWS);
  else if (row < 0 || row >= ROWS) return Tile.Empty;
  return level.tiles[row * COLS + col]!;
}

/** Tiles that block from every side. */
export function isSolid(tile: Tile): boolean {
  return tile === Tile.Solid || tile === Tile.Box;
}

/** Tiles that can only be landed on from above: one-way platforms and falling platforms. */
export function isPlatform(tile: Tile): boolean {
  return tile === Tile.OneWay || tile === Tile.Falling;
}

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}
