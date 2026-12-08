# Bonk Party — Design Document

An original browser game inspired by **Mario War** (Samuele Poletto, DOS, 2002): up to four players on one screen, stomping on each other's heads until one is left standing. The game runs in a browser on a TV or monitor, and players use their phones as controllers. Everything ships as one small Docker image that can be hosted as a web app anywhere.

---

## 1. Goals

- Play like the original Mario War's single game mode: each player has a number of lives, and the last player with lives left wins.
- 4 player slots. Empty slots are filled by CPU bots.
- Phones are the controllers: scan a QR code on the TV, and no app install is needed.
- Power-ups from item boxes.
- Unreal Tournament-style kill-streak announcer, with replaceable sound slots.
- 10 levels.
- Chiptune music.
- One Docker image with no external services, no database and no runtime dependencies.
- Runs on low-end hosts (512 MB RAM, weak CPU) and on the Fire TV Cube's Silk browser.

---

## 2. What is taken from the original

Only gameplay ideas are taken from Mario War. The name, characters, graphics, sounds, music and levels are this game's own or come from the free asset packs in section 11 (see section 17). The exception is the announcer voice lines, which come from *Unreal Tournament 2004* and are not licensed for redistribution (section 17).

| Original Mario War gameplay | This game |
|---|---|
| 4 characters, one screen, no scrolling | Same |
| Kill by jumping on an opponent's head | Same |
| Each player has a set number of lives; the last one standing wins | Same (the only mode) |
| Players spawn by dropping out of doors | Players spawn with a "materialize" effect (Pixel Adventure's *Appearing* animation) |
| The screen "crunches" when someone dies | Same, can be switched off |
| Levels wrap around at the screen edges | Same, horizontal and optional vertical wrap per level |
| Items | Not documented for the original. Power-ups are an addition, modeled on Super Mario War. |

---

## 3. Game rules

### 3.1 Match flow

1. **Lobby.** The TV shows the QR code, the room code and four player slots. Phones join, and the first phone to join is the **host**.
2. **Setup.** The host picks the settings on their phone (see 3.7). Empty slots show "CPU".
3. **Countdown.** The announcer counts "3, 2, 1, Go!". Players can't move until "Go!".
4. **Round.** Players play until one is left (see 3.5).
5. **Round results.** Shows the winner, the round wins so far, kills, deaths and best streak for 5 seconds.
6. **Next round or match end.** If someone reached the number of round wins needed, the match results are shown for 10 seconds and everyone returns to the lobby.

**Pausing and ending early**

- **Pause:** the host can pause at any time during a round's countdown or play, but not once the round is decided. The TV dims the arena and shows "PAUSED". Only the host can resume. After resuming, the "3, 2, 1, Go!" countdown runs again before play continues.
- **End match:** the host can end the match from the pause screen. The TV shows the match results so far, then everyone returns to the lobby. The player with the most round wins is the winner. If nobody has a round win, or several players share the most, the results say "MATCH OVER" without a winner.
- **All humans leave:** if no human phone is connected for 30 seconds during a match (the same grace period as a single disconnect, see 12.3), the match ends and the TV returns to the lobby. Bots never play on alone.

### 3.2 Lives and deaths

- Every player starts each round with **L lives** (host setting, default 5, range 1–10).
- A player loses a life when they:
  - get stomped,
  - are hit by an opponent's projectile (fireball or spiked ball),
  - touch a hazard (spikes, saw),
  - fall off the bottom of a level without vertical wrap.
- Getting killed by a hazard or falling out counts as a death with no killer. No one gets a kill for it.
- At 0 lives a player is out for the rest of the round and becomes a ghost spectator: semi-transparent and unable to interact.

### 3.3 Stomping

- **Kill rule:** player A kills player B when A is moving downward and A's feet were at or above B's head in the previous frame, with a 4-pixel tolerance.
- **Bounce:** after a stomp, A bounces up. Holding Jump gives a full bounce, letting go gives a short one.
- **Sides:** players who run into each other push apart without damage.
- **From below:** hitting a player from below bumps them up slightly, and the player below stops rising. Nobody dies.
- If two players stomp the same victim in the same frame, the one whose feet are higher gets the kill.

### 3.4 Respawning

- 1.5 seconds after a death (with lives left), the player reappears at a spawn point.
- The spawn point is chosen at random from the points farthest away from all living opponents.
- After spawning the player is **invulnerable for 2 seconds** and blinks. They can still stomp others during this time.
- Power-ups are lost on death.

### 3.5 Winning

- The round ends when only one player has lives left. That player wins the round.
- If the last players die in the same frame, the round is a **draw** and nobody gets a round win.
- **Match:** first to *W* round wins (host setting: 1, 2, 3 or 5; default 2).

### 3.6 Death effects

- The dead character plays its *Hit* animation, bounces up and falls off the bottom of the screen. This is the classic Mario-style death, not instant disappearance.
- **Screen crunch:** the arena briefly squashes vertically and shakes (about 150 ms).
- The killer gets a small "+1" pop-up. The victim's phone vibrates (Android only, iPhones don't support vibration from websites).

### 3.7 Host settings

| Setting | Options | Default |
|---|---|---|
| Lives | 1–10 | 5 |
| Rounds to win | 1, 2, 3, 5 | 2 |
| CPU players | Fill, Off | Fill |
| Power-ups | Off, Few, Normal, Many | Normal |
| CPU difficulty | Easy, Normal, Hard, Expert | Normal |
| Announcer | On, Off | On |
| Music | On, Off | On |
| Screen crunch | On, Off | On |

- Settings can only be changed in the lobby. They stay the same for the whole match.
- **The level can't be chosen.** Every round picks one at random, never the same as the round before.
- *Screen crunch: Off* also switches off the shaking from the POW shockwave.
- *Announcer: Off* silences the voice. The text is still shown (8.1).
- The TV checks every setting the host's phone sends against the choices above and ignores anything else.

---

## 4. Physics and feel

- The simulation runs at a **fixed 60 updates per second**, separate from the drawing rate. Slow devices then drop frames without the game slowing down.
- The game uses **32-pixel tiles**, the same as Super Mario War, so Super Mario War's movement numbers can be used directly as starting values. All values will be tuned by feel during development.
- The Pixel Adventure characters are 32 × 32 frames with a visible body of about 21–25 × 26–30 pixels, close to Super Mario War's 22 × 25 player. That's why 32-pixel tiles fit: with 16-pixel tiles the characters would be almost two tiles tall and the arena would feel cramped.

| Value | Starting value (px per update) |
|---|---|
| Walk speed | 4.0 |
| Acceleration | 0.5 |
| Ground friction | 0.2 |
| Air friction | 0.06 |
| Jump speed | 9.6 (a little above SMW's 9.0, see below) |
| Gravity | 0.40 |
| Speed cap on early jump release | 5.0 |
| Max fall speed | 16.0 (a little below SMW's 20 so fast falls can't skip through a 32 px tile) |
| Player hitbox | 20 × 26 px, bottom-centered in the 32 × 32 frame |

- **Jump height:** a full jump rises 110–120 px (about 3.5 tiles), depending on the order in which the physics code applies speed and gravity. SMW's 9.0 would only give 97–106 px, which leaves no safety margin for the level rules below. Letting go of Jump early gives a short hop (variable jump height).
- **Level rules that depend on the jump height** (checked automatically for every level, see 15):
  - a platform is at most **3 rows** above the surface a player jumps from, which needs 96 px;
  - an item box has at most **3 empty rows** between it and the surface below it, which needs 70 px of head rise (the character is 26 px tall); a box hit only from a trampoline is exempt;
  - **a full jump must rise at least 109 px (3.4 tiles).** The level check computes the real jump height from the physics values and fails loudly if tuning drops below this, instead of silently breaking routes.
- **Trampoline:** launches the player about 7 tiles high.
- **One-way platforms:** players can jump up through them from below. Pressing Down + Jump drops through.
- **No run button.** Players accelerate to full speed by holding a direction (see section 10).

---

## 5. Power-ups

### 5.1 Item boxes

- Levels place item boxes (`?` in the level files), drawn with Pixel Adventure's boxes.
- Hitting a box from below plays its *Hit* animation, breaks it and pops out a random power-up.
- The power-up slides along the ground with gravity, like a Mario mushroom. It disappears after 10 seconds if nobody takes it.
- Boxes come back after a delay set by the **Power-ups** setting: Few = 30 s, Normal = 15 s, Many = 8 s. Off removes all boxes.

### 5.2 Power-up list

**Passive** power-ups work as soon as you touch them. **Active** power-ups are stored and used with the **Action** button. A player holds at most **one** active power-up, and picking up a new one replaces it.

| Power-up | Type | Effect | Duration | Sprite (`Items/Fruits/`) | Weight |
|---|---|---|---|---|---|
| Extra life | Passive | +1 life (max 10, the highest Lives setting) | Instant | `Cherries.png` | 1 |
| Invincibility | Passive | Touching opponents kills them. Immune to stomps and hazards, but not to falling out. | 5 s | `Pineapple.png` + rainbow flash on the player | 0.7 |
| Double jump | Passive | One extra jump in mid-air (uses the character's *Double Jump* animation) | Until death | `Kiwi.png` | 2 |
| Shield | Passive | Absorbs one hit. The player bounces away instead of dying. | Until hit, max 15 s | `Melon.png` + bubble outline on the player | 2 |
| Fireball | Active | Action fires a fireball that bounces along the floor. 3 shots. | Until used up | `Orange.png` | 2 |
| Spiked ball | Active | Carried above the head. Action throws it in an arc, and it rolls for 3 seconds. | 1 throw | `Traps/Spiked Ball/Spiked Ball.png` (28 × 28) | 2 |
| POW | Active | Action sends a shockwave that **stuns** every opponent standing on the ground for 2 seconds: they can't move or jump and can be stomped. Players in the air are safe. | 1 use | `Strawberry.png` | 1 |

- Each fruit file is an animated strip of 17 frames, 32 × 32 each. `Items/Fruits/Collected.png` (6 frames) plays when any power-up is picked up.
- `Apple.png` and `Bananas.png` are unused and free for future power-ups.

- **Weight** is the relative chance of that power-up coming out of a box.
- On pickup, a short text pop-up names the power-up ("FIREBALL!"), and the HUD shows the stored item.
- **Kills by power-ups count** for kill streaks and multi-kills, the same as stomps. A stomp on a POW-stunned player counts as a normal stomp.

---

## 6. CPU bots

- With **CPU players: Fill** (the default), bots fill every slot no human has joined at the start of a round, so there are always 4 players.
- With **CPU players: Off**, only humans play. A match needs at least 2 players, so Start stays disabled until a second phone joins.
- A bot produces the **same input as a phone** (left, right, down, jump, action), so bots follow exactly the same rules as humans.
- **Navigation:** when a level loads, the game builds a map of all platform surfaces and how to move between them: walking, jumping, dropping down, trampolines and wrapping around the edges. The moves are found by running the real physics, so every route on the map can really be taken. The map also records from where each item box can be hit. Bots use this map to find routes.
- **Behaviors:**
  - Chase an opponent and try to get above them: the nearest one, by difficulty the weakest or the leader, preferably one no other bot is after. Leave a player alone for a moment after they come back.
  - Get away when an opponent is above them.
  - Go for item boxes and loose power-ups.
  - Use stored power-ups when an opponent is in range.
  - Avoid hazards: spikes, and saws where they will be by the time the bot gets there. Hazards are always in sight, so bots react to them at once, without their reaction delay.
- **Difficulty** changes reaction time, how often a bot decides, and how many human mistakes it makes (`SKILLS` in `shared/bots.ts`):

| | Easy | Normal | Hard | Expert |
|---|---|---|---|---|
| Reaction delay | 400 ms | 230 ms | 130 ms | 60 ms |
| Decides every | 300 ms | 170 ms | 100 ms | 50 ms, and on every landing |
| Moves come out a bit wrong | 50% | 25% | 10% | never |
| Doesn't always find the best move | often | sometimes | rarely | never |
| Notices someone about to land on it | 40% | 70% | 90% | always |
| Uses a stored power-up when it would hit | late | sometimes late | mostly at once | at once |
| Notices new power-ups and boxes after | 1 s | 0.5 s | 0.25 s | at once |
| Cares about power-ups | 30% | 60% | 85% | fully |
| Goes after | the leader | the nearest | a little the weakest | the weakest |
| Leaves a player alone after they come back | 4 s | 3 s | 2.5 s | only during spawn protection |

- Each difficulty is meant to be one even step up from the one below. `node scripts/bot-ladder.mjs` plays bots of neighboring difficulties against each other on every level and shows the share of knockouts (after `npm run build`).

- Bots are named "CPU" on the TV and in the HUD.
- If a human joins during a round, they wait in the lobby list and take over a bot slot at the start of the next round.

---

## 7. Levels

### 7.1 Format

- **In the game, every level is drawn with the Pixel Adventure graphics** (terrain, backgrounds, boxes, traps). The letters and symbols below are only how a level's layout is stored in its file and sketched in this document.
- The arena is **21 × 15 tiles of 32 × 32 pixels (672 × 480)**: one column wider than Mario War's 20 × 15, so there is a middle column (column 10) and a level can be an exact mirror image around it.
- Each level is a JSON file in `assets/levels/`:

```json
{
  "name": "Meadow",
  "theme": "grassland",
  "background": "hills",
  "music": "level1",
  "wrapX": true,
  "wrapY": true,
  "map": [
    "....................",
    "... 15 rows of 21 characters ..."
  ],
  "saws": [{ "path": [[10, 12], [4, 12], [16, 12]], "speed": 1.5 }]
}
```

**Saws**

- `path` lists tile positions as `[column, row]`. The saw's center moves through the centers of these tiles.
- The first point must be a `*` in the map, and every `*` needs a saw that starts there. The game refuses to load a level where they don't match.
- The route is a loop: after the last point the saw goes straight back to the first. So `[[10, 12], [4, 12], [16, 12]]` moves back and forth between columns 4 and 16.
- `speed` is in pixels per update (60 updates per second). 1.0 is about 2 tiles per second.
- Saws stand still during the countdown, like the players.

**Map characters**

| Char | Meaning |
|---|---|
| `.` | Empty |
| `#` | Solid ground |
| `=` | One-way platform (jump up through it, Down + Jump to drop) |
| `?` | Item box |
| `S` | Spawn point (it marks the empty tile above a surface) |
| `^` | Spikes (deadly) |
| `T` | Trampoline |
| `F` | Falling platform (drops 0.5 s after being stood on, returns 4 s after dropping) |
| `*` | Saw start position. The saw's route is listed in `saws`. |

- **Terrain style** chooses which block of `Terrain/Terrain (16x16).png` draws the ground. Each style is a 3 × 3 set of 16-pixel pieces (corners, edges, middle). Every 32-pixel ground tile is drawn as 2 × 2 of these pieces, picked automatically from the neighboring tiles, so maps don't need to specify edges or corners.

| `terrain` | Look | Cells in the terrain sheet (16 px grid: columns, rows) |
|---|---|---|
| `grass` | Green grass on brown dirt | columns 6–8, rows 0–2 |
| `autumn` | Orange leaves on red-brown dirt | columns 6–8, rows 4–6 |
| `candy` | Pink frosting on sandy dirt | columns 6–8, rows 8–10 |
| `stone` | Grey stone blocks | columns 0–2, rows 0–2 |
| `jade` | Dark green stone blocks | columns 0–2, rows 8–10 |
| `woodframe` | Wooden frame | columns 0–2, rows 4–6 |
| `clay` | Red clay blocks, each drawn whole (`block`) | columns 13–14, rows 1–2 |

- **A block style** (`"block": true` in the manifest) has no edges or corners: every ground tile is the same 32 × 32 block, so ground looks like stacked bricks.
- **Themes (11.7)** set the ground and platform style for a level: the built-in levels name a `theme` and one of its backgrounds, and leave `terrain` and `platforms` out. A level without a theme names `terrain`, `platforms` and a background tile itself, which is how levels were written before themes; a level with a theme can still set `terrain` or `platforms` to change the theme's.

- **Platform style** chooses the thin strip used for one-way platforms (`=`). Each strip is 16 × 5 pixels in three pieces (left end, middle, right end), drawn at the top of the tile.

| `platforms` | Look | Cells in the terrain sheet |
|---|---|---|
| `gold` | Gold strip with studs | columns 17–19, row 0 |
| `wood` | Brown wooden plank | columns 17–19, row 1 |
| `chain` | Grey metal chain | columns 17–19, row 2 |

- **Objects in a 32-pixel tile:**
  - Spikes (`^`): two copies of the 16 × 16 spike sprite side by side, on the tile's floor.
  - Trampoline (`T`): the 28 × 28 sprite, centered on the tile's floor.
  - Item box (`?`): the 28 × 24 sprite, centered in the tile.
  - Falling platform (`F`): one 32 × 10 sprite per tile, at the top of the tile.
  - Saw (`*`): the 38 × 38 sprite centered on its path, with `Traps/Saw/Chain.png` dots drawn along the path so players can see where it goes.
**How the traps work**

- **Spikes:** only the points are deadly: the bottom 8 pixels of the tile. A player can walk right up to the edge of a spike tile.
- **Saws:** deadly within 16 pixels of the saw's center.
- **Spikes and saws** kill with no killer (3.2). Invincibility and the spawn protection make players immune. A shield takes the hit: the player bounces away from a saw, or straight up out of spikes.
- **Trampoline:** the pad is 21 pixels below the top of the tile, where the sprite's pad is drawn. Landing on it launches the player about 7 tiles high, and a used-up double jump comes back. Power-ups and projectiles just rest on it.
- **Falling platforms** work like one-way platforms. Each `F` tile drops on its own when a player stands on it, so a player walking across a row of them makes them drop one after another.

- `wrapX` lets players leave one side of the screen and come back on the other. `wrapY` does the same for top and bottom. When `wrapY` is off, falling out of the bottom kills.

### 7.2 Starter levels

Every route in these layouts follows the level rules in section 4: platforms are at most 3 rows apart, every item box can be hit from below (the center box in Spike Pit from the trampolines), and every spawn point can reach every other one. Fine-tuning happens once the game is playable.

**Level 1: Meadow.** Simple warm-up level. Falling into the center gap brings you back in from the top.
Settings: `wrapX: true`, `wrapY: true`. Background: `Blue.png`. Terrain: `stone`. Platforms: `chain`. Music: Chiptune Adventures *Stage 1*.

```
.....................
.....................
.....................
..........S..........
.......=======.......
.....................
.S........?........S.
=====...........=====
.....................
.....................
...?....=====....?...
.....................
.S.................S.
########.....########
########.....########
```

**Level 2: Twin Towers.** Two tall towers split the arena into an inner fighting pit and outer lanes. The tower tops are the high ground.
Settings: `wrapX: true`, `wrapY: false`. Background: `Brown.png`. Terrain: `stone`. Platforms: `chain`. Music: Retro Game Music Pack *Level 1*.

```
.....................
...?.............?...
.....................
...S.............S...
..####.........####..
...##...........##...
...##...........##...
==.##...=====...##.==
...##...........##...
...##...........##...
==.##==...?...==##.==
...##...........##...
.S.##..S.....S..##.S.
#####################
#####################
```

**Level 3: Sky Islands.** No floor. Falling off the bottom brings you back in at the top, so fights keep going in a loop.
Settings: `wrapX: true`, `wrapY: true`. Background: `Purple.png`. Terrain: `stone`. Platforms: `chain`. Music: Chiptune Adventures *Stage 2*.

```
.....................
.....................
.....................
..........?..........
...S.............S...
..####.........####..
.....................
........=====........
...?.............?...
......==.....==......
.....................
...S......S......S...
.#####..#####..#####.
.....................
.....................
```

**Level 4: Spike Pit.** The floor is covered in spikes, except three trampolines in the middle. The trampolines launch you into the center item box.
Settings: `wrapX: true`, `wrapY: false`. Background: `Gray.png`. Terrain: `stone`. Platforms: `chain`. Music: Retro Game Music Pack *Level 2*.

```
.....................
.....................
..........S..........
...?....=====....?...
.....................
.S.................S.
=====...........=====
.....................
.....S....?....S.....
....====.....====....
.....................
S...................S
##.................##
##^^^^^^^TTT^^^^^^^##
#####################
```

**Level 5: Sawmill.** One saw moves up and down through the middle, and another runs along the ground. The middle platforms fall when you stand on them.
Settings: `wrapX: true`, `wrapY: false`. Background: `Yellow.png`. Terrain: `stone`. Platforms: `chain`. Music: Retro Game Music Pack *Level 3*. Saws: one moving vertically on column 10 between rows 1 and 9 (speed 1.0), one moving horizontally on row 12 between columns 4 and 16 (speed 1.5).

```
.....................
.....................
.....................
..S...............S..
.====...........====.
.....................
S.....?...*...?.....S
==.................==
.....................
.....................
.....FFF.....FFF.....
.....................
.S........*........S.
#####################
#####################
```

**Level 6: Cage.** No wrapping at all: walls on both sides and a ceiling, so a chase ends in a corner. Two item boxes hang from the ceiling over the top platform, and a bunker in the middle splits the floor in two.
Settings: `wrapX: false`, `wrapY: false`. Background: `Gray.png`. Terrain: `stone`. Platforms: `chain`. Music: Three Red Hearts *Rumble at the Gates*.

```
#####################
#.......?...?.......#
#...................#
#.S...............S.#
#===...=======...===#
#...................#
#...................#
#?...====...====...?#
#...................#
#.........S.........#
#===....#####....===#
#.......#####.......#
#..S....#####....S..#
#####################
#####################
```

**Level 7: Bounce House.** The top floor is 7 rows above the islands, too high to jump: the two trampolines are the way up. The gap between the islands drops you back in at the top, onto the middle platform, and a ledge across the side edge catches players who walk off the top floor.
Settings: `wrapX: true`, `wrapY: true`. Background: `Green.png`. Terrain: `stone`. Platforms: `chain`. Music: Three Red Hearts *Box Jump*.

```
.....................
.....................
.....................
....?...........?....
.....................
...S......S......S...
..====..=====..====..
.....................
.....................
.....................
==.................==
.....................
...S.T.........T.S...
..######.....######..
.....................
```

**Level 8: Crumble Bridge.** A bridge spans the arena over a spike pit. Its middle 11 tiles, under the item box, are falling platforms; the 3 tiles at each end are solid ground with a spawn point. Falling through a hole lands you in the spikes.
Settings: `wrapX: true`, `wrapY: false`. Background: `Purple.png`. Terrain: `stone`. Platforms: `chain`. Music: Three Red Hearts *Deep Blue*.

```
.....................
.....................
........?...?........
.....................
........S...S........
##.....=======.....##
##.................##
##.................##
##FFFF....?....FFFF##
##.................##
##.S.............S.##
#####FFFFFFFFFFF#####
#####...........#####
#####^^^^^^^^^^^#####
#####################
```

**Level 9: Grinder.** A saw laps the central block clockwise: along its roof, down one side, along the floor beneath it and back up, about 12 seconds per lap. The two item boxes are in the block's underside, right in the saw's lane.
Settings: `wrapX: true`, `wrapY: false`. Background: `Brown.png`. Terrain: `stone`. Platforms: `chain`. Music: Three Red Hearts *Out of Time*. Saw: a loop around the block through columns 6 and 14 and rows 6 and 11, starting at the middle of its roof (speed 1.2).

```
.....................
.....................
..?...............?..
.....................
.S.................S.
=====...........=====
..........*..........
.......#######.......
.......#######.......
.====..##?.?##..====.
.....................
..S...............S..
#####################
#####################
#####################
```

**Level 10: Ziggurat.** King of the hill: a stepped pyramid with 2-row steps fills the middle, with an item box above its peak. The edge of the floor is spikes with ledges over them, and high platforms on both sides hold two more boxes.
Settings: `wrapX: true`, `wrapY: false`. Background: `Yellow.png`. Terrain: `stone`. Platforms: `chain`. Music: Three Red Hearts *Pixel War 2*.

```
.....................
.....................
.....................
..?...............?..
..........?..........
..S...............S..
.====...........====.
........#####........
........#####........
......#########......
==....#########....==
....#############....
..S.#############.S..
^^#################^^
#####################
```

---

## 8. Kill streaks and announcer

### 8.1 Two kinds of streaks

The system works like Unreal Tournament's:

- **Multi-kill:** kills made within **4 seconds** of the previous kill.
- **Spree:** kills made in a row **without dying**. The count resets on death. The end of a spree is not announced.

| Event ID | Trigger | On-screen text |
|---|---|---|
| `first_blood` | First kill of the round | FIRST BLOOD |
| `double_kill` | Multi-kill 2 | DOUBLE KILL |
| `multi_kill` | Multi-kill 3 | MULTI KILL |
| `ultra_kill` | Multi-kill 4 | ULTRA KILL |
| `monster_kill` | Multi-kill 5 or more | MONSTER KILL |
| `killing_spree` | Spree 3 | KILLING SPREE |
| `rampage` | Spree 5 | RAMPAGE |
| `dominating` | Spree 7 | DOMINATING |
| `unstoppable` | Spree 9 | UNSTOPPABLE |
| `godlike` | Spree 11 or more | GODLIKE |
| `countdown_3`, `countdown_2`, `countdown_1` | Round start | 3, 2, 1 |
| `go` | Round start | GO! |
| `round_win` | Round won | (player) WINS THE ROUND |
| `match_win` | Match won | (player) WINS! |

- All thresholds are configurable in `assets/announcer/streaks.json`.
- **Only one announcer sound plays at a time.** If one kill triggers several events, the highest-priority one plays: multi-kill first, then spree, then first blood. At most one more sound can be queued behind it. The countdown never waits: each number cuts off whatever is playing.
- **On-screen text is always shown**, even when the sound file is missing or the announcer is off.

### 8.2 Announcer sounds

Every event above has a sound. The files sit in one folder, like the sound effects and the music:

```
assets/announcer/
  streaks.json          thresholds
  announcer.json        maps each event ID to a file name
  first_blood.wav
  double_kill.wav
  ...
```

- **All files have been replaced since M0** with the game's own recordings. The table below records the original placeholders.
- **Placeholders** are short chiptune stingers copied from the sound-effect pack and renamed to the event ID. They get more exciting as the streak grows, so you can tell the events apart before the real voice lines exist. Paths are inside the pack's main folder, *The Essential Retro Video Game Sound Effects Collection [512 sounds] By Juhani Junkala*.

| Event ID | Placeholder file | Length |
|---|---|---|
| `first_blood` | `General Sounds/Fanfares/sfx_sounds_fanfare2.wav` | 0.28 s |
| `double_kill` | `General Sounds/Coins/sfx_coin_double1.wav` | 0.21 s |
| `multi_kill` | `General Sounds/Coins/sfx_coin_cluster2.wav` | 0.41 s |
| `ultra_kill` | `General Sounds/Coins/sfx_coin_cluster7.wav` | 0.54 s |
| `monster_kill` | `General Sounds/Coins/sfx_coin_cluster8.wav` | 0.93 s |
| `killing_spree` | `General Sounds/Positive Sounds/sfx_sounds_powerup3.wav` | 0.42 s |
| `rampage` | `General Sounds/Positive Sounds/sfx_sounds_powerup11.wav` | 0.45 s |
| `dominating` | `General Sounds/Positive Sounds/sfx_sounds_powerup14.wav` | 0.51 s |
| `unstoppable` | `General Sounds/Positive Sounds/sfx_sounds_powerup12.wav` | 0.61 s |
| `godlike` | `General Sounds/Positive Sounds/sfx_sounds_powerup1.wav` | 0.84 s |
| `countdown_3`, `countdown_2`, `countdown_1` | `General Sounds/Simple Bleeps/sfx_sounds_Blip5.wav` | 0.11 s |
| `go` | `General Sounds/Menu Sounds/sfx_menu_select2.wav` | 0.31 s |
| `round_win` | `General Sounds/Fanfares/sfx_sounds_fanfare3.wav` | 0.29 s |
| `match_win` | `General Sounds/Fanfares/sfx_sounds_fanfare1.wav` | 0.52 s |
- **Replacing a sound:** put a file with the same name in `assets/announcer/`, or point `announcer.json` at a different file name.
- **Formats:** `.ogg`, `.mp3` or `.wav`. Sound only plays on the TV, and all three formats work in Chromium-based browsers like the Fire TV's Silk.
- **Missing or broken files** are skipped silently, and only the text is shown.
- **Without rebuilding the image:** mount a folder over `/app/assets/announcer`. See section 13.

---

## 9. Audio

### 9.1 Sound effects

All sound effects come from **"512 Sound Effects (8-bit style)"** by Juhani Junkala / SubspaceAudio (CC0). Paths are inside the pack's main folder. The choices are recorded in `assets/sfx/sfx.json`, so any sound can be swapped by changing one line.

The files were chosen by category, name and length. Listen to them once the game runs, and swap any that don't feel right.

| Event | File | Length |
|---|---|---|
| Jump | `Movement/Jumping and Landing/sfx_movement_jump1.wav` | 0.14 s |
| Double jump | `Movement/Jumping and Landing/sfx_movement_jump10.wav` | 0.11 s |
| Stomp (land on a head) | `General Sounds/Impacts/sfx_sounds_impact5.wav` | 0.14 s |
| Death (stomped or hit) | `Movement/Falling Sounds/sfx_sounds_falling1.wav` | 0.80 s |
| Hazard death (spikes, saw) | `General Sounds/Negative Sounds/sfx_sounds_damage1.wav` | 0.17 s |
| Out of lives | `General Sounds/Negative Sounds/sfx_sounds_negative1.wav` | 1.45 s |
| Spawn (materialize) | `Movement/Portals and Transitions/sfx_movement_portal5.wav` | 0.88 s |
| Item box hit | `General Sounds/Impacts/sfx_sounds_impact1.wav` | 0.09 s |
| Power-up appears | `General Sounds/Positive Sounds/sfx_sounds_powerup5.wav` | 0.23 s |
| Power-up collected | `General Sounds/Coins/sfx_coin_single2.wav` | 0.17 s |
| Extra life | `General Sounds/Positive Sounds/sfx_sounds_powerup16.wav` | 0.70 s |
| Invincibility starts | `General Sounds/Positive Sounds/sfx_sounds_powerup7.wav` | 0.66 s |
| Fireball | `Weapons/Single Shot Sounds/sfx_weapon_singleshot2.wav` | 0.13 s |
| Throw (spiked ball) | `Weapons/Melee/sfx_wpn_sword1.wav` | 0.11 s |
| Shield breaks | `General Sounds/Negative Sounds/sfx_sounds_damage2.wav` | 0.14 s |
| POW | `Explosions/Short/sfx_exp_short_hard2.wav` | 0.49 s |
| Stunned by POW | `General Sounds/Weird Sounds/sfx_sound_nagger2.wav` | 0.28 s |
| Trampoline | `Movement/Jumping and Landing/sfx_movement_jump6.wav` | 0.46 s |
| Falling platform starts to drop | `General Sounds/Interactions/sfx_sounds_interaction1.wav` | 0.12 s |
| Round over | `General Sounds/Weird Sounds/sfx_sound_refereewhistle.wav` | 0.37 s |
| Player joins (TV) | `General Sounds/Menu Sounds/sfx_menu_select1.wav` | 0.35 s |
| Player leaves (TV) | `General Sounds/Negative Sounds/sfx_sounds_error2.wav` | 0.26 s |
| Host changes a setting (TV) | `General Sounds/Menu Sounds/sfx_menu_move1.wav` | 0.04 s |

### 9.2 Music

Looping chiptune music from three packs:
- *Chiptune Adventures* by **Juhani Junkala** (CC0; the "4 Chiptunes (Adventure)" download), already OGG files.
- *Retro Game Music Pack* by **Juhani Junkala** (CC0; the "5 Chiptunes (Action)" download). It contains WAV files only, about 50 MB in total. They are converted to OGG for the game (see 11.5).
- *Three Red Hearts - Prepare to Dev* by **tallbeard** (https://tallbeard.itch.io/three-red-hearts-prepare-to-dev), already OGG files. Used for levels 6 to 10.

The files go in `assets/music/` under short names and are assigned in `assets/music/music.json`.

| When | Track | File in the game | Length |
|---|---|---|---|
| Start screen ("Press OK") | Retro Game Music Pack — *Title Screen* | `title.ogg` | 0:11 |
| Lobby | Chiptune Adventures — *4. Stage Select* | `lobby.ogg` | 0:21 |
| Level 1: Meadow | Chiptune Adventures — *1. Stage 1* | `level1.ogg` | 0:41 |
| Level 2: Twin Towers | Retro Game Music Pack — *Level 1* | `level2.ogg` | 1:14 |
| Level 3: Sky Islands | Chiptune Adventures — *2. Stage 2* | `level3.ogg` | 0:56 |
| Level 4: Spike Pit | Retro Game Music Pack — *Level 2* | `level4.ogg` | 1:13 |
| Level 5: Sawmill | Retro Game Music Pack — *Level 3* | `level5.ogg` | 1:22 |
| Level 6: Cage | Three Red Hearts — *Rumble at the Gates* | `level6.ogg` | 1:31 |
| Level 7: Bounce House | Three Red Hearts — *Box Jump* | `level7.ogg` | 1:39 |
| Level 8: Crumble Bridge | Three Red Hearts — *Deep Blue* | `level8.ogg` | 1:46 |
| Level 9: Grinder | Three Red Hearts — *Out of Time* | `level9.ogg` | 1:01 |
| Level 10: Ziggurat | Three Red Hearts — *Pixel War 2* | `level10.ogg` | 0:53 |
| Deciding round (a player is one round win away from winning the match; only when *Rounds to win* is 2 or more, otherwise every round would be one) | Chiptune Adventures — *3. Boss Fight* | `deciding.ogg` | 1:12 |
| Match results | Retro Game Music Pack — *Ending* | `ending.ogg` | 0:45 |

- All tracks loop. After a round ends, the music fades out under the round-over whistle and the round-win fanfare. The next round's track starts at its countdown.
- Music volume is lower than the effects and the announcer by default, so kills and announcer lines stay audible.
- The host can switch music off in the settings (3.7).

### 9.3 Audio rules

- Sound plays **only on the TV**. Phones stay silent apart from vibration.
- The TV page asks for one OK press on the remote before starting, because browsers block sound until the user interacts with the page. The same press switches the page to fullscreen.
- The press is taken from a key press (Enter, or the remote's OK) or a click. It is not taken from the moment a finger touches down: browsers only count a touch as a user action once the finger lifts, so on tablets and on Silk sound and fullscreen would be refused.
- If sound or fullscreen are still refused, every later tap, click or key press on the TV tries again until both work.
- Separate volume levels for sound effects, announcer and music, set in `assets/audio.json`.

---

## 10. Controls

### 10.1 Phone controller

The phone is used in landscape, with both thumbs.

```
+-------------------------------------------------+
|  [P2 Ninja Frog]  ◆ 4  [Fireball x3]     28 ms   |
|                                                 |
|   ┌───┐  ┌───┐                    ┌───┐         |
|   │ ◀ │  │ ▶ │              (B)   │ A │         |
|   └───┘  └───┘            ACTION  │JUMP│        |
|        ┌───┐                      └───┘         |
|        │ ▼ │                                    |
|        └───┘                                    |
+-------------------------------------------------+
```

| Button | Function |
|---|---|
| ◀ ▶ | Move. Holding a direction accelerates to full speed. |
| ▼ | Hold with Jump to drop through one-way platforms |
| A — Jump | Jump. Hold for a full jump, tap for a short hop. Also the full bounce after a stomp. |
| B — Action | Use the stored power-up: fire, throw or POW |

- **Multi-touch:** several buttons can be held at once, for example ▶ + A for a running jump.
- **Large touch areas:** each button's touch area is larger than its drawing, so near-misses still count.
- **Top bar:** shows your character, lives, stored power-up and connection lag.
- **Feedback:**
  - Vibration on death and on getting a kill (Android).
  - The screen flashes white on death and shows "Respawning…".
- **Keep-awake:** the phone screen stays on during a match. This uses the Wake Lock feature where available (HTTPS). On plain `http://`, or when Wake Lock is refused, a tiny silent video (embedded in the page, 16 × 16 pixels, 1 second, with a silent sound track) plays in a loop and is never shown: phones leave the screen on while a video with sound plays. It starts with the Join tap, and every tap on the controller restarts it if the browser stopped it.

### 10.2 Why there is an Action button

- The original Mario War's controls aren't documented. As a pure stomping game it most likely needed only left, right and jump.
- Super Mario War, which added power-ups, uses six controls: left, right, jump, down, "turbo" (run, fire, pick up and throw) and "power-up" (use a stored item).
- This game has power-ups that you fire or throw, so it needs **one extra button**: **Action**.
- Two-thumb phone play can't comfortably hold a run button while also moving and jumping. So this game has **no run button**: holding a direction is enough to reach full speed.

### 10.3 Keyboard (development and testing)

The TV page also accepts keyboard input so the game can be tested without phones:

| Player | Keys |
|---|---|
| P1 | Arrow keys, Z = jump, X = action |
| P2 | A/D/S, J = jump, K = action |

The TV keyboard also stands in for the host's phone: Enter starts a match in the lobby, Escape pauses and resumes, and Q ends the match while it's paused.

---

## 11. Art and screen layout

### 11.1 Graphics: Pixel Adventure 1

**Pixel Adventure 1** by Pixel Frog: CC0 on itch.io (listed as CC-BY 4.0 on OpenGameArt, so the game credits the author either way). All paths below are inside the zip's `Free/` folder.

**The four characters, one per player slot:**

| Slot | Character folder | HUD color |
|---|---|---|
| P1 | `Main Characters/Ninja Frog/` | Green `#6bf27a` |
| P2 | `Main Characters/Mask Dude/` | Orange `#ffb13d` |
| P3 | `Main Characters/Pink Man/` | Pink `#ff6fb5` |
| P4 | `Main Characters/Virtual Guy/` | Blue `#6fa8f5` |

- Each character has its own look, so the game doesn't need palette swaps.
- A colored arrow above each character's head, plus their HUD panel, shows which slot they are.

**Character animations** (the same files in each character folder; all frames are 32 × 32 and play at 20 frames per second):

| Game state | File | Frames |
|---|---|---|
| Standing | `Idle (32x32).png` | 11 |
| Running | `Run (32x32).png` | 12 |
| Rising | `Jump (32x32).png` | 1 |
| Falling | `Fall (32x32).png` | 1 |
| Double jump | `Double Jump (32x32).png` | 6 |
| Dying, stunned | `Hit (32x32).png` | 7 |

**Everything else used from the pack:**

| Game need | File | Size per frame |
|---|---|---|
| Spawn (materialize) | `Main Characters/Appearing (96x96).png` | 96 × 96, 7 frames |
| Out of lives (vanish) | `Main Characters/Desappearing (96x96).png` | 96 × 96, 7 frames |
| Ground | `Terrain/Terrain (16x16).png` (styles in 7.1) | 16 × 16 pieces |
| One-way platforms | `Terrain/Terrain (16x16).png` (styles in 7.1) | 16 × 5 pieces |
| Backgrounds of levels without a theme | `Background/Blue.png`, `Brown.png`, `Purple.png`, `Gray.png`, `Yellow.png` | 64 × 64, tiled and slowly scrolling. Levels with a theme use its pictures (11.7). |
| Title and lobby background | `Background/Gray.png` | 64 × 64 |
| Item box | `Items/Boxes/Box1/Idle.png`, `Hit (28x24).png`, `Break.png` | 28 × 24 (hit: 3 frames) |
| Power-ups | `Items/Fruits/*.png` (see 5.2) | 32 × 32, 17 frames |
| Pickup sparkle | `Items/Fruits/Collected.png` | 32 × 32, 6 frames |
| Spikes | `Traps/Spikes/Idle.png` | 16 × 16 |
| Saw | `Traps/Saw/On (38x38).png` and `Traps/Saw/Chain.png` | 38 × 38, 8 frames; chain dot 8 × 8 |
| Trampoline | `Traps/Trampoline/Idle.png` and `Jump (28x28).png` | 28 × 28, 8 frames when used |
| Falling platform | `Traps/Falling Platforms/On (32x10).png` and `Off.png` | 32 × 10, 4 frames |
| Spiked ball power-up | `Traps/Spiked Ball/Spiked Ball.png` | 28 × 28 |
| Landing and skid dust | `Other/Dust Particle.png` | 16 × 16 |
| Match-win confetti | `Other/Confetti (16x16).png` | 16 × 16, 6 frames |
| Screen wipe between rounds | `Other/Transition.png` | 44 × 44 |
| On-screen text | `Menu/Text/Text (White) (8x10).png` and `Text (Black) (8x10).png` | 8 × 10 per letter |

- **Item boxes:** `Box1` is used. `Box2` and `Box3` look the same apart from color and stay unused.
- **On-screen text** in the arena, the HUD and the lobby uses the pack's pixel font. It only has capital letters A–Z, digits 0–9 and `. , : ? ! ( ) + -`, with no `/`, `'` or `…`. All pixel-font text is written in capitals with those characters, which is why player names are limited to 8 letters or digits (11.4).
- **The VT323 web font** is used on the TV for the few texts the pixel font can't show, such as "Reconnecting…". Phones use VT323 for text and Press Start 2P for titles and button letters (11.6).
- **Not used:** `20 Enemies.png` and `Hello.png` (preview pictures), `Items/Checkpoints/`, `Menu/Buttons/`, `Menu/Levels/`, `Other/Shadow.png`, and the traps `Arrow`, `Blocks`, `Fan`, `Fire`, `Platforms`, `Rock Head`, `Spike Head` and `Sand Mud Ice`.
- **Not in the pack:** the fireball, the shield bubble, the POW shockwave, the stun stars and the slot arrows. They will be drawn as small original sprites in the same style.

### 11.2 Resolution and scaling

- **Internal canvas: 960 × 540 pixels (16:9).** It scales by exactly ×2 to 1080p and ×4 to 4K, with smoothing off so pixels stay sharp. Smaller screens (for example 720p) show it at ×1 with black borders.
- **The arena (672 × 480) sits in the middle**, from x 144 to 816. The two 144-pixel side columns hold the HUD, two players per side. Each HUD panel is 96 pixels wide (88 for its content) and ends 8 pixels short of the arena, so a dark gap separates them. There are 30-pixel margins above and below the arena. The arena's frame is drawn 1 pixel outside it, and the panels line up with the frame at the top and bottom (y 29 to 511).
- **Overscan safety:** important information stays about 5% away from the screen edges, because some TVs cut them off. The HUD panels' content starts 44 pixels from the edge (4.6%), so that the wider arena fits.

```
+----------+------------------------------+----------+
|  P1      |                              |  P2      |
|  lives   |                              |  lives   |
|  [item]  |        ARENA 672x480         |  [item]  |
|----------|        (21x15 tiles)         |----------|
|  P3      |                              |  P4      |
|  lives   |                              |  lives   |
|  [item]  |                              |  [item]  |
+----------+------------------------------+----------+
```

- Each panel shows the character, lives as small diamonds in the slot color (an outline for each life lost), kills, round wins and the stored power-up as its fruit icon.

### 11.3 TV screens

| Screen | Shows |
|---|---|
| Start | "PRESS OK TO START" (needed to unlock sound and switch to fullscreen) |
| Lobby | Big QR code and the room code under it, 4 player slots with characters (or "CPU"), and all of the host's current settings in two columns under the slots |
| Countdown | Arena with players frozen, then 3-2-1-GO |
| Game | Arena and HUD (lives, kills, round wins, power-ups), plus announcer text in the middle of the arena |
| Round results | Winner, "FIRST TO 2 WINS", and a table of round wins, kills, deaths and best streak |
| Match results | Overall winner with their character running, a table of round wins, kills and deaths over the whole match, and confetti. After 10 seconds, back to the lobby. |
| Paused | Arena dimmed with "PAUSED" and "HOST: RESUME OR END MATCH" |
| Connection lost | "Reconnecting…", retrying automatically |

### 11.4 Phone screens

| Screen | Shows |
|---|---|
| Join | Room code field (filled in automatically from the QR code) and a name field (up to 8 letters or digits, because the TV's pixel font has no other characters) |
| Lobby (player) | Your character, and "Waiting for host…" |
| Lobby (host) | The settings from 3.7, plus Start and Kick buttons. Start is disabled while fewer than 2 players are possible. The settings fill the screen in two columns, so the controller buttons are hidden until the match starts. |
| Controller | The layout from 10.1. The host's controller also has a small Pause button in the top bar. |
| Waiting | Joined during a match: "You play from the next round" |
| Paused (host) | Resume and End match buttons |
| Paused (player) | "Paused by host" |
| Spectating | Shown when out of lives: "You're out — watch the TV" |
| Results | Your stats for the round. At the end of the match: who won the match, and your round wins, kills and deaths. |

### 11.5 Where the downloaded files go

| Download | Goes to | How |
|---|---|---|
| *Pixel Adventure 1* zip | `assets/sprites/pixel-adventure/` | Copy the contents of the zip's `Free/` folder, keeping all folder and file names as they are (about 190 KB). `assets/sprites/manifest.json` points the game at the files listed in 11.1. |
| *512 Sound Effects* zip | `assets/sfx/` | Copy only the 23 files from 9.1, without their folders, keeping their file names. The rest of the pack (about 28 MB) is not included. |
| *512 Sound Effects* zip | `assets/announcer/` | Copy the files from 8.2 and rename each one to its event ID, for example `sfx_coin_cluster8.wav` → `monster_kill.wav`. |
| *Chiptune Adventures* (OGG) zip | `assets/music/` | Copy the four OGG files and rename them as in 9.2: *Stage 1* → `level1.ogg`, *Stage 2* → `level3.ogg`, *Boss Fight* → `deciding.ogg`, *Stage Select* → `lobby.ogg`. |
| *5 Chiptunes (Action)* zip | `assets/music/` | Convert the five WAV files to OGG and name them as in 9.2: *Title Screen* → `title.ogg`, *Level 1* → `level2.ogg`, *Level 2* → `level4.ogg`, *Level 3* → `level5.ogg`, *Ending* → `ending.ogg`. Together they shrink from about 50 MB to about 6 MB. |
| *Superpowers Background Elements* zip | `assets/themes/<theme>/` | Copy the backgrounds each theme uses from the zip's `backgrounds/` folder and rename them as in 11.7, for example `8.png` → `grassland/hills.png`. The zip's `LICENSE.txt` and `CREDIT.txt` go to `assets/themes/`. |
| *Three Red Hearts - Prepare to Dev* | `assets/music/` | Copy five OGG files and rename them as in 9.2: *Rumble at the Gates* → `level6.ogg`, *Box Jump* → `level7.ogg`, *Deep Blue* → `level8.ogg`, *Out of Time* → `level9.ogg`, *Pixel War 2* → `level10.ogg`. |

- **Converting a WAV file to OGG** uses the free tool ffmpeg, for example:
  `ffmpeg -i "Juhani Junkala [Retro Game Music Pack] Level 1.wav" -c:a libvorbis -q:a 5 level2.ogg`
- The `INFO.txt` files from the music zips aren't needed by the game. Their license notes are covered in section 17.

### 11.6 Look: Void Arena

A dark arcade look that suits the *Unreal Tournament* announcer: a near-black void in neutral graphite and silver, soft glows and faint CRT scanlines.

**Color means a player.** The four slot colors (11.1) are the only colors the game itself adds, and they are used only for things that belong to a player: their HUD panel and lobby card, their name, their lives, their slot arrow, announcer lines and results titles about them (11.6), and their whole phone once they have joined: the controller buttons, the top bar, the host's settings and Start button, and the pause screen all use their slot color as the accent (the join screen, before a slot is known, is silver). Everything else is neutral. The colors live in `client/tv/theme.ts` and, for the phone, in the CSS variables of `client/phone/style.css`.

| Name | Color | Used for |
|---|---|---|
| Void | `#07070a` | Behind everything; also the dimming over the level backgrounds |
| Panel | `#111116` | HUD panels, lobby cards, phone buttons |
| Line | `#2c2d36` / `#4a4c58` | Thin lines, switched-off keys, the dashed border of empty or knocked-out panels |
| Silver | `#d9dde8` | The arena frame, headings, glows, the QR ring, the phone's join screen |
| Split | `#4d505e` / `#a9adbb` | The dark and light copies behind announcer text and titles |
| Text | `#f4f5f8` / `#8e909b` | Values / labels, "OUT", "RECONNECTING" |

- **Level backgrounds** are the theme's pictures (11.7) with the void color laid over them at 45% opacity: the scene shows, and players, platforms and boxes still stand out. The tiles of the title screen, the lobby and levels without a theme get 78%, so they stay a dark tint.
- **Glows:** the arena frame, platforms, item boxes, spikes and saws have a faint silver glow; the shield bubble and the POW shockwave are silver too. HUD panels and lobby cards glow in their slot color. A knocked-out player's panel turns dim with a dashed border. The fireball (orange) and the stun stars (yellow) keep their own colors.
- **Announcer text and titles** have a darker copy to the left and a lighter copy to the right (a split), plus a glow. A line about a player (a streak, "ANNA WINS THE ROUND", "ANNA WINS!", and the winner's title on the results screens) is drawn entirely in that player's color, the split in a darker and a lighter shade of it, and the player's name under a streak line too. Lines about nobody (the countdown, GO, DRAW, PAUSED) are white with grey edges and a silver glow. Long announcer lines drop to a smaller size so they fit the arena.
- **Scanlines:** one faint dark line in every three pixels over the whole TV picture, except over the lobby's QR code so phones scan it easily. The phone page has the same lines over everything.
- **Fonts:** the TV draws its text with the pack's pixel font, tinted to any color. The web fonts [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P) (CodeMan38) and [VT323](https://fonts.google.com/specimen/VT323) (Peter Hull) are served from `client/phone/fonts/` (about 30 KB together, SIL Open Font License, text in `fonts/LICENSE.txt`). No font is loaded from another server.

### 11.7 Level themes

A theme gives levels a look of their own: a ground style, a platform style and a set of background pictures. Each theme is one folder in `assets/themes/`:

```
assets/themes/grassland/
├── theme.json
├── hills.png
├── clouds.png
└── forest.png
```

```json
{
  "name": "Grassland",
  "terrain": "grass",
  "platforms": "wood",
  "backgrounds": { "hills": "hills.png", "clouds": "clouds.png", "forest": "forest.png" }
}
```

- A level names its theme by folder (`"theme": "grassland"`) and picks one of the theme's backgrounds (`"background": "hills"`). Levels of a theme share ground and platforms; each can have its own background.
- `terrain` and `platforms` are styles of the sprite manifest (7.1). A new theme can combine any of them; only a new ground or platform style needs an entry in the manifest.
- **Adding a theme** needs no code: make the folder with its pictures and `theme.json`, then use it in a level. The TV loads `themes/<folder>/theme.json` when a level asks for it. A theme or background that doesn't exist falls back to grass ground, wood platforms and the `Blue` tile, and the TV logs a warning. The tests check that every built-in level's theme and background exist.
- **Background pictures** come from *Superpowers Background Elements* by Pixel-boy (CC0, 17). They are 137 × 89 and drawn at the smallest whole-number scale that covers the 672 × 480 arena (6×), with sharp pixels and centered, so a little is cut off at the edges. They don't scroll. Any size works for new pictures; one about the arena's shape loses the least.
- **Pictures must not look like places to stand:** no ledges or floating islands in the middle of the arena, or players try to land on them.

| Theme | Ground | Platforms | Backgrounds (from the pack's `backgrounds/`) | Levels |
|---|---|---|---|---|
| `grassland` | `grass` | `wood` | `hills` (8), `clouds` (7), `forest` (1) | Meadow (hills), Sky Islands (clouds), Sawmill (forest), Bounce House (clouds) |
| `desert` | `clay` | `wood` | `pyramids` (9), `red-rocks` (18) | Ziggurat (pyramids), Crumble Bridge (red-rocks) |
| `castle` | `stone` | `chain` | `castle` (2), `castle-hall` (29) | Twin Towers (castle), Cage (castle-hall) |
| `underground` | `woodframe` | `chain` | `mine` (39), `lava` (27) | Spike Pit (mine), Grinder (lava) |

---

## 12. Architecture

```mermaid
flowchart LR
  P1[Phone 1<br/>controller page] -- WebSocket --> S
  P2[Phone 2] -- WebSocket --> S
  P3[Phone 3] -- WebSocket --> S
  S[Node.js server<br/>rooms + relay<br/>no game logic] -- WebSocket --> TV[TV browser<br/>runs the game:<br/>physics, bots, drawing, audio]
  TV -- WebSocket --> S
```

### 12.1 Principles

- **The TV browser runs the whole game:** physics, rules, bots, drawing and audio. Its decisions are final.
- **The server only manages rooms and passes messages along.** It never runs the game, so it needs almost no CPU or memory.
- **Phones only send button states** and receive small status updates (lives, item, vibrate).

### 12.2 Technology

- **TypeScript** for all three parts: server, TV page and phone page.
  - The game logic (`shared/`) has no browser-specific code. That makes it testable in Node.
  - Compiled with `tsc` only, with no bundler. The browser loads the output as standard JavaScript modules.
- **Server:**
  - Node.js 22 LTS, using only built-in modules (`http`, `crypto`, `fs`).
  - A small built-in WebSocket implementation that covers what the game needs: text messages, ping/pong and close.
  - **No runtime dependencies.**
- **TV page:** HTML5 Canvas 2D and the Web Audio API.
- **QR code:** created in the TV browser by *qrcode-generator* (MIT license). Its single file `qrcode.js` is downloaded once from the npm package and committed as `client/vendor/qrcode.js`, together with its license text.

### 12.3 Rooms

- The TV opens the start page and creates a room. The server returns a **4-letter code** that leaves out letters that are easy to confuse (I, O).
- **Up to 4 phones per room.** A fifth phone is refused with "Room full".
- **Multiple rooms can run on one server**, so a public instance can host several games at once. The limit is set by `MAX_ROOMS`.
- **TV disconnects:** the room is kept for 60 seconds so the TV can reconnect. After that it is deleted.
- **Phone disconnects:** the player keeps their slot for 30 seconds, and their character stands still. If they don't come back, a bot takes over the slot at the next round. A reloaded phone reclaims its slot using a token saved in the browser.
- **Host leaves:** the next player who joined becomes host.
- **All humans leave during a match:** the match ends after the 30-second grace period and the TV returns to the lobby (3.1).

### 12.4 Messages

All messages are small JSON objects.

- **Routing:** the server passes a phone's message to the TV of its room, adding the phone's `slot`. A TV message for one phone carries `to: <slot>`, and the server delivers it only to that phone. A TV message without `to` goes to every phone in the room.

| Direction | Type | Content |
|---|---|---|
| TV → server | `create` | `code` and `token` when the TV reconnects to its room (after a reload) |
| Server → TV | `created` | `code`, `token` (to take the room back after a reload), `publicUrl` (`PUBLIC_URL`, or empty) |
| Phone → server | `join` | `code`, `name`, `token` (when reconnecting) |
| Server → phone | `joined` | `slot`, `token`, `isHost`, `name` (as cleaned up by the server) |
| Server → TV | `player` | `slot`, `name` (null when the slot is free), `connected`, `host` |
| Server → TV or phone | `error` | `code`: `no_room`, `room_full`, `room_closed`, `replaced` (opened again somewhere else), `busy` or `too_many` (a server limit, 12.5) or `bad_request` |
| Phone → TV | `in` | `b`: button bitmask (left = 1, right = 2, down = 4, jump = 8, action = 16), `s`: sequence number. The server adds `slot`. |
| TV → phone | `st` | `to`, `lives`, `item` (name and uses left), `phase` (lobby / countdown / play / paused / out / results), `isHost`, and when they apply: `dead` (waiting to respawn), `stats` (the round's result), `match` (the match's result), `waiting` (joined during a match), `settings` and `canStart` (in the lobby) |
| TV → phone | `buzz` | `to`, vibration pattern |
| Host phone → TV | `settings` | only the settings that change, as text (for example `"lives": "7"`) |
| Host phone → TV | `start`, `kick`, `pause`, `resume`, `end` | (`slot` for kick) |
| Phone → TV, TV → phone | `ping`, `pong` | timestamp, used to show lag |

- **Host only:** the server drops `settings`, `start`, `kick`, `pause`, `resume` and `end` from anyone but the host.

- **Input is sent whenever a button changes,** plus a repeat every 250 ms so a lost message can't leave a button stuck.
- **Lag:** typical button-to-TV delay is under 30 ms when the server is on the same network, or 30–100 ms when it's hosted online in a nearby region.

### 12.5 Server safety limits

| Limit | Value |
|---|---|
| Maximum message size | 1 KB |
| Messages per second per connection | 120 |
| Room codes | Random, not sequential |
| Connections that send nothing | Closed after 60 seconds |
| Stored data | Nothing. All state is kept in memory. |
| Rooms at the same time | `MAX_ROOMS` (default 20) |
| Connections in total | `MAX_CONNECTIONS` (default 200) |
| Connections per internet address | `MAX_CONNECTIONS_PER_IP` (default 12) |
| Rooms per internet address | `MAX_ROOMS_PER_IP` (default 2) |

- **What visitors see when a limit is reached:** "Server busy, try again later" for the total limits, and "Too many games from your network" for the per-address limits. Running games are never affected.
- **Why 12 connections per address:** when the game is hosted online, all devices on one home Wi-Fi share a single internet address. One game needs the TV plus 4 phones, so 12 leaves room for two games, reconnects and a page reload.
- **Finding a visitor's address behind a proxy:** most web hosts put a proxy in front of the container, so every connection seems to come from the proxy. The server then uses the last address in the `X-Forwarded-For` header, which the host's proxy adds. When the container is reachable directly with no proxy in front, set `TRUST_PROXY=false` so visitors can't fake their address with that header.

### 12.6 Bandwidth

Free hosts often limit monthly traffic, so the server keeps downloads small:

| What | How |
|---|---|
| Graphics, sounds and levels | Cached by the browser for 7 days. Their addresses include a version (`/assets/v-1a2b3c4d/…`): a hash of every asset's name, size and date, made when the server starts. A new image, or a changed mounted folder after a restart, gets new addresses, so the new files are downloaded fresh. The server fills the address into the pages. |
| Pages (HTML) | Checked with the server each time (`no-cache` with an ETag), so a new version always shows up. |
| Code (JS, CSS) | Checked with the server each time, like the pages. A file that didn't change answers `304 Not Modified` with no body. |
| Code and JSON files | Compressed (gzip) once while the image is built (`scripts/compress.mjs`), so the server spends no CPU on compression. A `.gz` copy older than its file (an edited file in a mounted folder) is skipped. The pages are compressed once at start. |
| Music | Only the start-screen and lobby tracks load at first. Each level's track loads while the countdown is shown, and the deciding-round and results tracks load when they're first needed. |
| Phones | Load only the controller page, under 100 KB. No game graphics or sounds. |

**Typical first visit for a TV:** about 0.2 MB of graphics, 0.8 MB of sound effects, 1.4 MB of announcer lines, and 1–2 MB per music track as it's needed. Later visits load almost nothing thanks to the cache.

### 12.7 Web addresses

| Address | Purpose |
|---|---|
| `/` | TV page |
| `/c/ABCD` | Phone controller for room ABCD (the QR code's target) |
| `/ws` | WebSocket endpoint |
| `/healthz` | Health check, returns `ok` |
| `/assets/...` | Sprites, sounds and levels |

The TV builds the QR link from the address it was opened with. `PUBLIC_URL` overrides this when that address isn't reachable from phones, for example when the TV page was opened via `localhost`.

---

## 13. Hosting and deployment

### 13.1 Docker image

- **Multi-stage build:**
  - Stage 1 compiles the TypeScript.
  - Stage 2 is `node:22-alpine` with only the compiled files and assets.
- Runs as a **non-root** user.
- **Size:** about 80 MB to download, about 270 MB unpacked (most of it is Node itself).
- **Resource use:** under 100 MB of RAM and close to no CPU, so even a small 512 MB instance is enough.
- **Same image everywhere:**
  - It listens on `PORT`.
  - The pages use `ws://` on plain HTTP and `wss://` on HTTPS automatically.
  - No host-specific settings are built in.
- **Health check:** the image includes a Docker `HEALTHCHECK` on `/healthz`.

### 13.2 Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Port to listen on. Hosts that assign a port set this automatically. |
| `PUBLIC_URL` | (empty) | Base URL for the QR code when the page's own address can't be used |
| `MAX_ROOMS` | `20` | Maximum number of rooms at the same time |
| `MAX_CONNECTIONS` | `200` | Maximum number of connections in total |
| `MAX_CONNECTIONS_PER_IP` | `12` | Maximum connections from one internet address |
| `MAX_ROOMS_PER_IP` | `2` | Maximum rooms created from one internet address |
| `TRUST_PROXY` | `true` | Use the `X-Forwarded-For` header to find visitors' addresses. Set to `false` when no proxy is in front of the container. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

### 13.3 Optional folders to mount

| Container path | Purpose |
|---|---|
| `/app/assets/announcer` | Your announcer sounds, so they can be changed without rebuilding the image |
| `/app/assets/levels` | Extra or edited levels |

If nothing is mounted, the files built into the image are used. **After changing files in a mounted folder, restart the container:** the assets version (12.6) is worked out at start, and browsers keep the old files for 7 days until the version changes.

### 13.4 Requirements for the host

The image runs as a standard web app on any host that can run a Docker container. The host only needs to:

- forward HTTP traffic to the container's `PORT`,
- allow WebSocket connections on the same address,
- keep the TV and the phones able to reach that address.

HTTPS is optional. If the host or a proxy in front of it provides HTTPS, the game uses it automatically.

### 13.5 TV: Fire TV Cube with the Silk browser

- Silk is Chromium-based and supports everything the game needs: Canvas, WebSockets and Web Audio.
- **One OK press** on the start screen unlocks sound and switches to fullscreen.
- **After that, the TV needs no remote input.** The host phone controls everything.
- **Screensaver:** if the Fire TV screensaver starts during a long lobby wait, increase its delay in the Fire TV settings. The TV page also tries to keep the screen awake on its own.

---

## 14. Project structure

```
/
├── .github/                CI, release and pull-request-title workflows, Dependabot, pull request template
├── CHANGELOG.md            written by release-please on each release
├── CONTRIBUTING.md         pull requests, commit titles and how releases work
├── Dockerfile
├── LICENSE                 MIT, for the code
├── README.md
├── release-please-config.json, .release-please-manifest.json   release settings and the last released version
├── package.json            dev tools only: typescript (Playwright for the browser test is installed separately)
├── tsconfig.json
├── docs/                   DESIGN.md (this document), PLAYING.md (how to play, for players) and images/ (README screenshots)
├── scripts/                build helpers (copying static client files, gzip copies for the image)
├── server/                 Node server: static files and caching, rooms, WebSocket, limits
├── shared/                 game logic with no browser code: physics, rules, bots, streaks, level loading
├── client/
│   ├── common/             code shared by both pages: the WebSocket connection, slot colors and characters, the assets' address
│   ├── tv/                 TV page: canvas drawing, audio, HUD, lobby screens
│   ├── phone/              phone controller page, and fonts/ (Press Start 2P, VT323, OFL)
│   └── vendor/             qrcode.js + its MIT license
├── assets/
│   ├── sprites/            pixel-adventure/ (from the zip) + manifest.json + original extra sprites
│   ├── levels/             level1.json … level10.json
│   ├── themes/             one folder per level theme: theme.json + background pictures (11.7)
│   ├── sfx/                23 selected sound effects + sfx.json
│   ├── announcer/          streaks.json + announcer.json + 16 sounds named by event
│   └── music/              9 OGG tracks + music.json
└── tests/                  unit tests, and browser/ with the browser test
```

---

## 15. Testing

- **Unit tests** (Node's built-in test runner) for the game logic:
  - stomp and kill rules, including edge cases (same-frame stomps, deaths from below),
  - lives, round end and draws,
  - power-up effects,
  - multi-kill and spree counting, and announcer priority,
  - hazards: spikes, saws, trampolines and falling platforms, and bots avoiding them,
  - host settings: only valid choices are taken,
  - the server: rooms, messages, the safety limits (12.5) and the caching and compression rules (12.6),
  - level loading and checks: 21 × 15, at least 4 spawn points, every spot reachable from every spawn point, and every item box hittable from below. Routes are checked with the real physics, using the bots' navigation map.
- **Browser test** (`npm run test:browser`, development only, not in the image):
  - Headless Chrome, driven by Playwright, opens the TV page plus four simulated phones. Playwright is installed separately (`npm i -D playwright`, `npx playwright install chromium`), so `npm ci` and the image stay small.
  - All four phones join and their buttons reach the TV. Then three leave, and the host plays a 1-life match against bots until the match results show.
  - It checks that the match ends, that every asset address carries the version (12.6), and that no page errors or failed requests appear.
- **Device checklist** before release:
  - Fire TV Cube (Silk): start, fullscreen, sound, 60 fps, overscan margins.
  - Android phone (Chrome): multi-touch, vibration, staying awake, reconnecting.
  - iPhone (Safari): multi-touch, staying awake, reconnecting.
  - Docker image runs as a web app over both HTTP and HTTPS.

---

## 16. Milestones

The game is built one milestone at a time, in this order. Each milestone builds on the previous one and ends with a check that can be done on a real TV and phone. A milestone only includes what's listed for it. Later features stay out until their milestone.

| # | Milestone | Scope | Done when |
|---|---|---|---|
| M0 | Assets | Fill `assets/` from the downloaded packs as described in 11.5: graphics, the 38 selected sounds, renamed announcer placeholders and the 9 music tracks converted to OGG | All files from 11.5 are in the repository |
| M1 | Server, rooms, phone connection, Docker image | Node server and WebSocket (12.2–12.4, 12.7), rooms and join codes, TV start and lobby screens with QR code, phone join and controller pages, host role, `Dockerfile` with `PORT` and `/healthz` (13.1, 13.2) | The image runs, a phone scans the QR code, and its button presses show on the TV |
| M2 | Movement and one level | Fixed 60 Hz simulation and physics (4), canvas scaling (11.2), terrain and platform drawing (7.1), Meadow, character animations (11.1), keyboard input for testing (10.3) | Players run and jump in Meadow with the planned feel |
| M3 | Core rules | Stomping, lives, respawning with the materialize effect, death effects and screen crunch, winning a round, round results, HUD side panels (3.2–3.6) | A full round with 2 humans can be won |
| M4 | CPU bots | Navigation map, behaviors and difficulty levels (6), the *CPU players* setting | A full round can be played with 1 human against 3 bots |
| M5 | Power-ups | Item boxes and all 7 power-ups, including the POW stun (5), bots using them | Item boxes and all 7 power-ups work for humans and bots |
| M6 | Audio and announcer | Sound effects (9.1), music (9.2), kill streaks and announcer events with placeholders (8), volume settings | Sounds, music and every streak event play at the right moments |
| M7 | All levels and match flow | Levels 2–5 with saws, spikes, trampolines and falling platforms (7.2), all host settings (3.7), match flow with rounds to win, pause and End match, the all-humans-leave rule, match results with confetti | A full match runs from lobby to match results on every level |
| M8 | Hosting hardening | Connection limits (12.5), bandwidth rules (12.6), README, the tests and device checklist (15) | The image passes the device checklist over HTTP and HTTPS |

---

## 17. Credits and licenses

- **Inspired by:** *Mario War* by Samuele Poletto (2002) and *Super Mario War* by Florian Hufsky, Two52 and contributors. No code, graphics, sounds or levels are taken from either game.
- **Graphics:** *Pixel Adventure 1* by Pixel Frog — https://pixelfrog-assets.itch.io/pixel-adventure-1
- **Sound effects:** *512 Sound Effects (8-bit style)* by SubspaceAudio — https://opengameart.org/content/512-sound-effects-8-bit-style
- **Music:** *5 Chiptunes (Action)* and *4 Chiptunes (Adventure)* by Juhani Junkala (SubspaceAudio) — https://opengameart.org/content/5-chiptunes-action and https://opengameart.org/content/4-chiptunes-adventure
- **Level backgrounds:** *Superpowers Background Elements* by Pixel-boy for Sparklin Labs (CC0) — https://github.com/sparklinlabs/superpowers-asset-packs
- **Music for levels 6 to 10:** *Three Red Hearts - Prepare to Dev* by tallbeard — https://tallbeard.itch.io/three-red-hearts-prepare-to-dev
- **QR codes:** *qrcode-generator* by Kazuhiko Arase (MIT license)
- **Fonts:** *Press Start 2P* by CodeMan38 and *VT323* by Peter Hull, both under the SIL Open Font License 1.1
- **Announcer voice lines:** the *Unreal Tournament 2004* announcer, © Epic Games, from The Sounds Resource — https://sounds.spriters-resource.com/pc_computer/unrealtournament2004/asset/417097/ . Not covered by the project's license.
- **No Nintendo names, characters, graphics or sounds are used.**
