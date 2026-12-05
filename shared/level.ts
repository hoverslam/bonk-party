// Level files and tile queries (DESIGN.md 7.1).

export const TILE = 32;
export const COLS = 20;
export const ROWS = 15;
export const ARENA_W = COLS * TILE; // 640
export const ARENA_H = ROWS * TILE; // 480

/** A level as stored in assets/levels/*.json. */
export interface LevelData {
  name: string;
  background: string;
  terrain: string;
  platforms: string;
  music: string;
  wrapX: boolean;
  wrapY: boolean;
  map: string[];
  saws?: { path: [number, number][]; speed: number }[];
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
  data.map.forEach((line, row) => {
    if (typeof line !== 'string' || line.length !== COLS) {
      throw new Error(`${where}: row ${row} has ${String(line?.length)} characters, needs ${COLS}`);
    }
    [...line].forEach((ch, col) => {
      const tile = TILE_CHARS[ch];
      if (tile === undefined) throw new Error(`${where}: unknown character "${ch}" at column ${col}, row ${row}`);
      tiles.push(tile);
      if (ch === 'S') spawns.push({ col, row });
    });
  });
  if (spawns.length === 0) throw new Error(`${where}: no spawn points (S)`);
  return { data, tiles, spawns, wrapX: !!data.wrapX, wrapY: !!data.wrapY };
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

/** Tiles that can only be landed on from above. */
export function isPlatform(tile: Tile): boolean {
  return tile === Tile.OneWay;
}

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}
