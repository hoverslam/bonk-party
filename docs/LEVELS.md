# Making a level

A level is one JSON file in `assets/levels/`. Part 1 explains how to write that file. Part 2 shows how to add it to the game.

## Part 1: The level file

### A complete example

This is Level 5, *Sawmill* (`assets/levels/level5.json`):

```json
{
  "name": "Sawmill",
  "theme": "grassland",
  "background": "forest",
  "music": "level5",
  "wrapX": true,
  "wrapY": false,
  "map": [
    ".....................",
    ".....................",
    ".....................",
    "..S...............S..",
    ".====...........====.",
    ".....................",
    "S.....?...*...?.....S",
    "==.................==",
    ".....................",
    ".....................",
    ".....FFF.....FFF.....",
    ".....................",
    ".S........*........S.",
    "#####################",
    "#####################"
  ],
  "saws": [
    {"path": [[10, 6], [10, 1], [10, 9]], "speed": 1.0},
    {"path": [[10, 12], [4, 12], [16, 12]], "speed": 1.5}
  ]
}
```

### Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | text | yes | The level's name. Players see it when the host picks a level on their phone. |
| `theme` | text | no | The level's look: the name of a folder in `assets/themes/`. It sets the ground and platforms and lists the backgrounds to pick from. See [Themes](#themes). |
| `background` | text | yes | With a theme: one of the theme's backgrounds, for example `hills`. Without a theme: one of the background tiles `Blue`, `Brown`, `Gray`, `Green`, `Purple` or `Yellow`. Any other value falls back to the `Blue` tile. |
| `terrain` | text | without a theme | How solid ground (`#`) looks. See [Terrain styles](#terrain-styles). With a theme, leave it out to use the theme's, or set it to change it. Any unknown value falls back to `grass`. |
| `platforms` | text | without a theme | How one-way platforms (`=`) look. See [Platform styles](#platform-styles). With a theme, leave it out to use the theme's, or set it to change it. Any unknown value falls back to `wood`. |
| `music` | text | yes | The music played during the level. It must be a key from `assets/music/music.json`, for example `level1` to `level5`. If the key doesn't exist, the level plays with no music. |
| `wrapX` | `true` / `false` | yes | `true`: a player who leaves on the left or right comes back on the other side. `false`: the left and right edges are walls. |
| `wrapY` | `true` / `false` | yes | `true`: a player who falls out at the bottom comes back in at the top, and the other way round. `false`: falling out at the bottom kills, and the area above the screen is open air. |
| `map` | list of text | yes | The layout: exactly **15 rows** of exactly **21 characters**. See [Map characters](#map-characters). |
| `saws` | list | only if the map has a `*` | The routes of the saws. See [Saws](#saws). Leave it out, or write `"saws": []`, if the level has no saws. |

### The map

- The arena is 21 tiles wide and 15 tiles high. Each tile is 32 × 32 pixels, so the whole arena is 672 × 480.
- Each text in `map` is one row, starting from the top. Each character in a row is one tile, starting from the left.
- Positions are counted from 0. Column 0 is the left edge and column 20 the right edge. Row 0 is the top and row 14 the bottom.
- Column 10 is the exact middle, and row 7 is the middle row. To make a level symmetric, mirror it around column 10: column c on the left matches column 20 − c on the right. Something centered must have an odd width, for example 1, 3 or 5 tiles.
- You never draw edges or corners. The game looks at the neighboring tiles and picks the right graphics.

### Map characters

| Char | Name | What it does |
|---|---|---|
| `.` | Empty | Open air. |
| `#` | Solid ground | Blocks players from every side. |
| `=` | One-way platform | Players can jump up through it from below and stand on top. Down + Jump drops through it. |
| `?` | Item box | Solid like ground. Hitting it from below releases a power-up. It comes back after a while, depending on the host's Power-ups setting. With Power-ups off, item boxes are removed. |
| `S` | Spawn point | Where players appear. Put it in the **empty tile just above a surface**, not in the ground. The tile itself counts as empty. |
| `^` | Spikes | Deadly. Only the points kill: the bottom 8 pixels of the tile. Players can walk right up to the edge of a spike tile. Put them on top of ground. |
| `T` | Trampoline | Landing on it launches the player about 7 tiles high and gives back a used double jump. Put it on top of ground. |
| `F` | Falling platform | Works like a one-way platform. It drops 0.5 seconds after someone stands on it and comes back 4 seconds after it dropped. Each `F` tile falls on its own. |
| `*` | Saw start | Where a saw starts. The tile itself counts as empty. Every `*` needs a route in `saws`. |

Any other character stops the level from loading.

### Saws

Each entry in `saws` describes one saw:

```json
{ "path": [[10, 12], [4, 12], [16, 12]], "speed": 1.5 }
```

| Field | Description |
|---|---|
| `path` | The route, as a list of tiles written `[column, row]`. It needs at least 2 points. The **first point must be a `*`** in the map. The saw's center moves in straight lines through the centers of these tiles. |
| `speed` | Pixels per update. The game runs 60 updates per second, so `1.0` is about 2 tiles per second. Must be more than 0 and at most 16. |

- The route is a loop: after the last point the saw goes straight back to the first one. To make a saw move back and forth, start in the middle and list both ends. For example, `[[10, 12], [4, 12], [16, 12]]` moves between columns 4 and 16.
- Saws ignore walls and platforms. They go through everything.
- A saw kills anyone within 16 pixels of its center. A shield or invincibility protects the player.
- The game draws chain dots along the path, so players can see where the saw goes.
- Every `*` needs exactly one saw that starts there, and every saw must start at a `*`. If they don't match, the level doesn't load.

### Themes

A theme is a folder in `assets/themes/` with a `theme.json` and its background pictures. The built-in themes:

| `theme` | Ground | Platforms | `background` |
|---|---|---|---|
| `grassland` | `grass` | `wood` | `hills`, `clouds`, `forest` |
| `desert` | `clay` | `wood` | `pyramids`, `red-rocks` |
| `castle` | `stone` | `chain` | `castle`, `castle-hall` |
| `underground` | `woodframe` | `chain` | `mine`, `lava` |

**Making your own theme:** make a folder, for example `assets/themes/snow/`, put the background pictures in it, and write a `theme.json`:

```json
{
  "name": "Snow",
  "terrain": "stone",
  "platforms": "gold",
  "backgrounds": { "peaks": "peaks.png", "forest": "snowy-forest.png" }
}
```

- `terrain` and `platforms` are any of the styles below.
- `backgrounds` maps the names levels use to the picture files in the folder. A level then uses `"theme": "snow"` and `"background": "peaks"`.
- Pictures are scaled up by a whole number until they cover the arena, and centered. Small pixel-art pictures look best. Avoid ledges or islands in the middle of a picture: players try to stand on them.
- The game darkens the picture a little so the players stand out.

### Terrain styles

| `terrain` | Look |
|---|---|
| `grass` | Green grass on brown dirt |
| `autumn` | Orange leaves on red-brown dirt |
| `candy` | Pink frosting on sandy dirt |
| `stone` | Grey stone blocks |
| `jade` | Dark green stone blocks |
| `woodframe` | Wooden frame |
| `clay` | Red clay blocks, every tile one whole block |

### Platform styles

| `platforms` | Look |
|---|---|
| `gold` | Gold strip with studs |
| `wood` | Brown wooden plank |
| `chain` | Grey metal chain |

### Design rules

Players and bots have to be able to reach every part of the level. The tests (Part 2, step 3) check these rules with the real physics:

- **Players can jump at most 3 rows up.** A platform can be at most 3 rows above the surface a player jumps from.
- **Item boxes have to be hittable from below.** Leave at most 3 empty rows between a box and the surface under it. A box that can only be reached with a trampoline is fine.
- **At least 4 spawn points.** Up to 4 players play at once. Spread the spawn points out: a player always appears at a spawn point away from the others.
- **Every place to stand must be reachable from every spawn point.** Walking, jumping, dropping, trampolines and wrapping around the edges all count.
- **With `wrapY: false`, close the bottom.** Falling out of the bottom kills, and players who are used to wrapping don't expect it. So every level either wraps top and bottom or has a solid bottom row. For a deadly pit, put spikes on a solid floor.
- **With `wrapX: false`, the sides are walls.** Players can't reach the other side through the edge.

A full jump rises about 3.5 tiles, so 3 rows leaves a little margin.

## Part 2: Adding the level to the game

The game finds levels by number: `level1.json`, `level2.json` and so on. There are 10 now, so these steps add an 11th level. For the 12th and so on, use the next free number.

1. **Save the file** as `assets/levels/level11.json`.

2. **Raise the level count.** In `client/tv/main.ts`, change

   ```ts
   const LEVEL_COUNT = 10;
   ```

   to `11`. The game loads this many level files, and every round picks one of them at random.

3. **Add it to the tests.** In `tests/levels.test.ts`, add the level's `name` to the end of `NAMES`:

   ```ts
   const NAMES = ['Meadow', 'Twin Towers', 'Sky Islands', 'Spike Pit', 'Sawmill', 'Cage', 'Bounce House', 'Crumble Bridge', 'Grinder', 'Ziggurat', 'My Level'];
   ```

   The test also expects `"music"` to be `level11`. To give the level its own track, copy an `.ogg` file to `assets/music/level11.ogg` and add `"level11": "level11.ogg"` to `assets/music/music.json`.

4. **Run the tests:**

   ```sh
   npm test
   ```

   If a test fails, its message names the column and row of the problem: a spawn point that isn't on a surface, a platform that can't be reached, or a box that can't be hit. The level loader's messages work the same way, for example `Level "My Level": row 3 has 20 characters, needs 21`.

5. **Play it.** Start the game with `npm run dev` and play a few rounds. The level can't be chosen: every round picks one at random, never the same twice in a row.

### Changing levels without changing code

If you run the Docker image, you can mount your own folder over `/app/assets/levels` and restart the container. This only **replaces** the ten levels (`level1.json` to `level10.json`). An 11th level still needs step 2 and a new build.
