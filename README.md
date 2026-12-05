# Stomp War

A party game for up to four players on one screen: jump on each other's heads until one player is left standing. The game runs in a web browser on a TV or monitor, and every player uses their own phone as the controller. They scan a QR code, and there's no app to install. Empty places are filled with computer players.

Stomp War is an original game inspired by the gameplay of *Mario War* (2002). It ships as one small Docker image with no database, no external services and no runtime dependencies, so it runs on a home server or on any web host that can run a container.

**How to play:** see [docs/PLAYING.md](docs/PLAYING.md).

## Features

- 1 to 4 human players on phones, with CPU players (easy, normal, hard) in the empty places
- Lives, stomps, respawns and a match of several rounds, with round and match results
- 5 levels with wrap-around edges, spikes, saws, trampolines and falling platforms
- 7 power-ups from item boxes: extra life, invincibility, double jump, shield, fireball, spiked ball and POW
- Kill-streak announcer (FIRST BLOOD, DOUBLE KILL, RAMPAGE …), sound effects and chiptune music
- Host settings, plus pause, resume and end match, all from the host's phone
- Phones reconnect to their place after a dropped connection or a page reload
- Several games at once on one server, with limits that protect it from overload

## How it works

```
 Phones (controllers)              Server (Node.js)               TV browser
 send button presses  ──WebSocket──▶ rooms + relay  ──WebSocket──▶ runs the whole game:
 get lives, items,    ◀───────────── no game logic  ◀───────────── physics, bots, drawing, sound
 vibration
```

- **The TV runs the game:** physics, rules, bots, drawing and sound all run in the TV's browser.
- **The server only manages rooms** (4-letter codes) **and passes messages along.** It needs very little memory and CPU.
- **Phones only send button states** and show what the TV sends them: lives, the power-up being carried, the host's settings. A phone loads less than 100 KB.

## Running it

### With Docker

```sh
docker build -t stomp-war .
docker run -d --name stomp-war -p 8080:8080 stomp-war
```

1. On the TV, open `http://<server address>:8080`. Use the computer's network address, for example `http://192.168.1.20:8080`, not `localhost`, because the phones have to reach the same address.
2. Press OK or click once. This turns on the sound and fullscreen.
3. Scan the QR code with the phones.

If the TV opens the page through an address the phones can't use, set `PUBLIC_URL` to one they can, for example `-e PUBLIC_URL=http://192.168.1.20:8080`. The QR code then points there.

The image is about 80 MB to download, uses less than 100 MB of RAM, and has a health check on `/healthz`.

### From the source

You need Node.js 22 or newer.

```sh
npm ci
npm run dev      # compile, then start on http://localhost:8080
```

`npm run build` compiles to `dist/`, and `npm start` runs the compiled server.

## Configuration

All settings are environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Port to listen on. Hosts that assign a port set this themselves. |
| `PUBLIC_URL` | (empty) | Base address for the QR code, when the TV page's own address can't be reached from phones |
| `MAX_ROOMS` | `20` | Games at the same time |
| `MAX_CONNECTIONS` | `200` | Connections in total (each game uses 1 for the TV and 1 per phone) |
| `MAX_CONNECTIONS_PER_IP` | `12` | Connections from one internet address |
| `MAX_ROOMS_PER_IP` | `2` | Games started from one internet address |
| `TRUST_PROXY` | `true` | Read visitors' addresses from the `X-Forwarded-For` header. Set this to `false` when no proxy is in front of the server. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

**When a limit is reached,** new visitors see "Server busy, try again later" or "Too many games from your network". Games that are already running are never affected. One connection can send at most 120 messages per second, and anything above that is dropped.

**Why 12 connections per address:** when the server is online, every device on one home Wi-Fi shares the same internet address. One game needs the TV and 4 phones, so 12 leaves room for two games, reconnects and page reloads.

### Your own announcer sounds or levels

Mount a folder over the built-in one:

```sh
docker run -d -p 8080:8080 \
  -v /path/to/my-announcer:/app/assets/announcer:ro \
  -v /path/to/my-levels:/app/assets/levels:ro \
  stomp-war
```

- **Announcer folder:** it needs `announcer.json` (which file plays for which event) and `streaks.json` (the streak thresholds), plus the sound files. Copy `assets/announcer/` as a starting point.
- **Levels folder:** it needs `level1.json` to `level5.json`. The level format is described in [docs/DESIGN.md](docs/DESIGN.md#71-format).
- **After changing files in a mounted folder, restart the container.** Browsers keep the game's files for 7 days. A restart gives the files new addresses, so browsers fetch the new versions.

## Hosting online

The image runs on any host that can run a Docker container. The host has to:

- forward HTTP traffic to the container's `PORT`,
- allow WebSocket connections on the same address (`/ws`).

HTTPS is optional. When the host or a proxy provides it, the pages switch to secure WebSockets (`wss://`) by themselves. HTTPS also lets phones keep their screen on with the browser's Wake Lock feature. On plain HTTP a fallback is used.

Most hosts put a proxy in front of the container, and the default `TRUST_PROXY=true` is right for them. When the container is reachable directly with no proxy in front, set `TRUST_PROXY=false`, or visitors could fake their address to get around the per-address limits.

### Keeping downloads small

Free hosts often limit monthly traffic. Stomp War keeps it low in four ways:

- **Graphics, sounds and levels:** the browser keeps them for 7 days. Their addresses include a version (`/assets/v-1a2b3c4d/...`), so an update is fetched fresh anyway.
- **Pages and code:** the browser checks them with the server each time. A file that hasn't changed costs a few bytes.
- **Compression:** code and JSON files get a gzip copy while the image is built, so the server spends no CPU compressing.
- **Music:** each track loads only when it's first needed.

A TV's first visit loads about 2.5 MB, plus 1–2 MB per music track. Later visits load almost nothing.

### TV: Fire TV and other TV browsers

The game is made for 1080p TVs and works in Amazon's Silk browser on the Fire TV Cube.

- Press OK once on the start screen. After that, the TV needs no remote: the host's phone controls everything.
- If the Fire TV screensaver starts during a long wait in the lobby, increase its delay in the Fire TV settings.

## Development

### Project structure

```
server/      Node server: static files, rooms, WebSocket, limits (built-in modules only)
shared/      game logic without browser code: physics, rules, bots, items, hazards, streaks, levels, protocol
client/
  common/    code used by both pages: the connection, player colors and characters, the assets' address
  tv/        TV page: drawing, sound, HUD, screens
  phone/     phone controller page and its fonts
  vendor/    qrcode.js and its MIT license
assets/      sprites, sound effects, announcer, music, levels
scripts/     build helpers: copying static files, gzip copies for the image
tests/       unit tests (Node's test runner) and the browser test
docs/        DESIGN.md (the full design) and PLAYING.md (for players)
```

Everything is TypeScript, compiled with `tsc` only. There is no bundler: the browser loads the compiled files as standard JavaScript modules. The game logic in `shared/` has no browser code, so the tests run it in Node.

### Testing

```sh
npm test                # unit tests: rules, physics, bots, items, hazards, levels, server, limits, caching
npm run test:browser    # the browser test (see below)
```

**The browser test** opens the TV page and four phones in headless Chrome. All four join and their buttons reach the TV. Then three leave, and the host plays a match against bots until the match results show, with no errors or failed requests. It needs Playwright, which isn't part of the image or of `npm ci`. Install it once:

```sh
npm i -D playwright
npx playwright install chromium
```

To run the test with a Chrome or Chromium you already have, set `CHROME_PATH` to its executable.

**Without phones,** the TV page also takes keyboard input:

| Player | Keys |
|---|---|
| P1 | Arrow keys, Z = jump, X = action |
| P2 | A / D / S, J = jump, K = action |

Enter starts a match from the lobby, Escape pauses and resumes, and Q ends a paused match.

### Before a release

Check on real devices:

- **Fire TV Cube (Silk):** start, fullscreen, sound, smooth 60 fps, nothing cut off at the screen edges.
- **Android phone (Chrome):** several buttons at once, vibration, the screen stays on, reconnecting.
- **iPhone (Safari):** several buttons at once, the screen stays on, reconnecting.
- **The Docker image** works as a web app over both HTTP and HTTPS.

## Credits

- **Graphics:** [*Pixel Adventure 1*](https://pixelfrog-assets.itch.io/pixel-adventure-1) by Pixel Frog, CC0.
- **Sound effects:** [*512 Sound Effects (8-bit style)*](https://opengameart.org/content/512-sound-effects-8-bit-style) by SubspaceAudio (Juhani Junkala), CC0.
- **Music:** Juhani Junkala (SubspaceAudio), CC0:
  - [*5 Chiptunes (Action)*](https://opengameart.org/content/5-chiptunes-action) (*Retro Game Music Pack*): title, levels 2, 4 and 5, match results;
  - [*4 Chiptunes (Adventure)*](https://opengameart.org/content/4-chiptunes-adventure) (*Chiptune Adventures*): lobby, levels 1 and 3, deciding round.
- **Announcer voice lines:** [*Unreal Tournament 2004* announcer](https://sounds.spriters-resource.com/pc_computer/unrealtournament2004/asset/417097/), © Epic Games, from The Sounds Resource. See the license note below.
- **Fonts:** [*Press Start 2P*](https://fonts.google.com/specimen/Press+Start+2P) by CodeMan38 and [*VT323*](https://fonts.google.com/specimen/VT323) by Peter Hull, SIL Open Font License 1.1 (`client/phone/fonts/LICENSE.txt`).
- **QR codes:** [*qrcode-generator*](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, MIT license (`client/vendor/LICENSE`).
- **Inspired by:** *Mario War* by Samuele Poletto (2002) and *Super Mario War* by Florian Hufsky, Two52 and contributors. No code, graphics, sounds or levels are taken from either game.

## License

**Stomp War's code is under the [MIT license](LICENSE).** That covers everything in `server/`, `shared/`, `client/` (except `client/vendor/` and `client/phone/fonts/`), `scripts/` and `tests/`, plus the level files in `assets/levels/` and the documentation.

The assets keep their own licenses:

| What | License |
|---|---|
| `assets/sprites/` (Pixel Adventure 1) | CC0 1.0: public domain, no conditions |
| `assets/sfx/` (512 Sound Effects) | CC0 1.0 |
| `assets/music/` (Juhani Junkala's chiptunes) | CC0 1.0 |
| `client/vendor/qrcode.js` | MIT, © Kazuhiko Arase |
| `client/phone/fonts/` (Press Start 2P, VT323) | SIL Open Font License 1.1 |
| `assets/announcer/*.wav` (Unreal Tournament 2004 voice lines) | © Epic Games. **Not covered by this project's license and not licensed for redistribution.** |

**About the announcer sounds:** they are taken from a commercial game and come with no license. Don't publish them, for example in a public repository, a public Docker image or a public server, without Epic Games' permission. To share the game, replace them with sounds you're allowed to use. Put them in `assets/announcer/` with the same file names, or mount your own folder as described above.

**Trademarks:** Stomp War is not affiliated with or endorsed by Nintendo, Epic Games, or the authors of *Mario War* or *Super Mario War*. It uses no Nintendo names, characters, graphics or sounds. *Unreal Tournament* is a trademark of Epic Games.
