# Bonk Party

[![CI](https://github.com/hoverslam/bonk-party/actions/workflows/ci.yml/badge.svg)](https://github.com/hoverslam/bonk-party/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/hoverslam/bonk-party)](https://github.com/hoverslam/bonk-party/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A party game for up to four players on one screen: jump on each other's heads until one player is left standing. The game runs in a web browser on a TV, and every player uses their own phone as the controller. They scan a QR code, and there's no app to install. Empty places are filled with computer players.

![A match on the TV in the red rocks of the Desert theme: four players, a crumbling bridge and spiked balls](docs/images/game.png)

![Left: the lobby with QR code, room code and the four players who joined. Right: a phone as the controller, with d-pad, Jump and Action in the player's color](docs/images/lobby-and-phone.png)

- 1 to 4 players on phones, CPU players for the empty places
- 10 levels in 4 themes (grassland, desert, castle, underground) with spikes, saws, trampolines and falling platforms
- 7 power-ups, a kill-streak announcer, sound effects and chiptune music
- The host sets up, starts and pauses the match from their phone

**How to play:** [docs/PLAYING.md](docs/PLAYING.md). **How it's built:** [docs/DESIGN.md](docs/DESIGN.md). **What changed:** [CHANGELOG.md](CHANGELOG.md). **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md).

## Live demo

Try it at **https://bonk-party-latest.onrender.com/**

The demo is only there to show what the game looks like. It runs on a small free server, so don't use it for real game nights: run your own copy as described below.

## Running it

### With Docker

```sh
docker run -d --name bonk-party -p 8080:8080 ghcr.io/hoverslam/bonk-party:latest
```

The image runs on 64-bit PCs and servers (amd64) and on ARM computers such as a Raspberry Pi 4 or 5 (arm64). Use a version number instead of `latest`, for example `:1.0.0`, to stay on one release. `:edge` is the newest unreleased code. To build the image yourself instead: `docker build -t bonk-party .`

1. On the TV, open `http://<server address>:8080`. Use the computer's network address, for example `http://192.168.1.20:8080`, not `localhost`, because the phones have to reach the same address.
2. Press OK or click once. This turns on the sound and fullscreen.
3. Scan the QR code with the phones.

### From the source

You need Node.js 22 or newer.

```sh
npm ci
npm run dev    # compile and start on http://localhost:8080
npm test       # unit tests
```

## Settings

All settings are environment variables, for example `-e PUBLIC_URL=http://192.168.1.20:8080`.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `PUBLIC_URL` | (empty) | Address the QR code points to, when the phones can't use the address the TV opened |
| `MAX_ROOMS` | `20` | Games at the same time |
| `MAX_CONNECTIONS` | `200` | Connections in total (a game uses 1 for the TV and 1 per phone) |
| `MAX_CONNECTIONS_PER_IP` | `12` | Connections from one internet address |
| `MAX_ROOMS_PER_IP` | `2` | Games started from one internet address |
| `TRUST_PROXY` | `true` | Take visitors' addresses from `X-Forwarded-For`. Set it to `false` when no proxy is in front of the server. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

**Your own announcer sounds, levels or themes:** mount a folder over `/app/assets/announcer`, `/app/assets/levels` or `/app/assets/themes`, then restart the container after each change. Start from a copy of the folder in `assets/`. How to make a level: [docs/LEVELS.md](docs/LEVELS.md).

## Hosting online

The image runs on any host that can run a Docker container, as long as it allows WebSocket connections (on `/ws`). HTTPS is optional: when the host provides it, the game uses it by itself. Most hosts put a proxy in front of the container, which is what the default `TRUST_PROXY=true` expects.

## Credits

- **Graphics:** [*Pixel Adventure 1*](https://pixelfrog-assets.itch.io/pixel-adventure-1) by Pixel Frog, CC0.
- **Sound effects:** [*512 Sound Effects (8-bit style)*](https://opengameart.org/content/512-sound-effects-8-bit-style) by SubspaceAudio (Juhani Junkala), CC0.
- **Level backgrounds:** [*Superpowers Background Elements*](https://github.com/sparklinlabs/superpowers-asset-packs) by Pixel-boy for Sparklin Labs, CC0.
- **Music:** [*5 Chiptunes (Action)*](https://opengameart.org/content/5-chiptunes-action) and [*4 Chiptunes (Adventure)*](https://opengameart.org/content/4-chiptunes-adventure) by Juhani Junkala (SubspaceAudio), CC0, and [*Three Red Hearts - Prepare to Dev*](https://tallbeard.itch.io/three-red-hearts-prepare-to-dev) by tallbeard (levels 6 to 10).
- **Fonts:** [*Press Start 2P*](https://fonts.google.com/specimen/Press+Start+2P) by CodeMan38 and [*VT323*](https://fonts.google.com/specimen/VT323) by Peter Hull, SIL Open Font License 1.1.
- **QR codes:** [*qrcode-generator*](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, MIT license.
- **Inspired by:** *Mario War* by Samuele Poletto (2002) and *Super Mario War* by Florian Hufsky, Two52 and contributors. No code, graphics, sounds or levels are taken from either game.

## License

**The code is under the [MIT license](LICENSE).** That covers everything in `server/`, `shared/`, `client/` (except `client/vendor/` and `client/phone/fonts/`), `scripts/` and `tests/`, plus the level files in `assets/levels/`, the `theme.json` files in `assets/themes/` and the documentation.

The assets keep their own licenses:

| What | License |
|---|---|
| `assets/sprites/` (Pixel Adventure 1) | CC0 1.0 |
| `assets/themes/` pictures (Superpowers Background Elements) | CC0 1.0 |
| `assets/sfx/` (512 Sound Effects) | CC0 1.0 |
| `assets/music/` (Juhani Junkala's chiptunes) | CC0 1.0 |
| `assets/music/level6.ogg` to `level10.ogg` (Three Red Hearts) | as stated on [the pack's page](https://tallbeard.itch.io/three-red-hearts-prepare-to-dev) |
| `client/vendor/qrcode.js` | MIT, © Kazuhiko Arase |
| `client/phone/fonts/` (Press Start 2P, VT323) | SIL Open Font License 1.1 |
