# Contributing

## Setup

You need Node.js 22 or newer.

```sh
npm ci
npm run dev    # compile and start on http://localhost:8080
npm test       # unit tests (CI runs these on every pull request)
```

How the game is built: [docs/DESIGN.md](docs/DESIGN.md). How to make a level: [docs/LEVELS.md](docs/LEVELS.md).

## Pull requests

`main` only changes through pull requests, and only when CI passes.

1. Make a branch, for example `git switch -c add-level-11`.
2. Commit and push it, then open a pull request on GitHub.
3. Give the pull request a [Conventional Commits](https://www.conventionalcommits.org) title. A check enforces it.
4. Merge with **Squash and merge** once CI is green. The title becomes the one commit on `main`.

| Title | Use it for | Next version |
|---|---|---|
| `feat: add level 11` | Something new for players | 1.**1**.0 |
| `fix: bots get stuck on spikes` | A bug fix | 1.0.**1** |
| `feat!: …` or `fix!: …` | A change that breaks something, for example custom levels or settings that stop working | **2**.0.0 |
| `docs:`, `chore:`, `ci:`, `refactor:`, `test:`, `build:`, `style:` | Nothing players notice | no release |
| `perf:`, `revert:` | Faster code, undoing an earlier change | 1.0.**1** |

Only the title counts. Commits inside the branch can say anything.

## Releases

Releases are automatic, run by [release-please](https://github.com/googleapis/release-please):

1. After each merge, a bot updates one open pull request named **chore(main): release X.Y.Z**. It holds the next version in `package.json` and the new [CHANGELOG.md](CHANGELOG.md) entry, both worked out from the pull request titles since the last release.
2. To release, merge that pull request.
3. GitHub then tags the commit `vX.Y.Z`, creates a release with the changelog, and publishes the Docker image `ghcr.io/hoverslam/bonk-party` as `X.Y.Z`, `X.Y`, `X` and `latest`, for amd64 and arm64.

To choose the version yourself, put `Release-As: 2.0.0` on its own line in the description of a pull request before squash-merging it.

Every merge to `main` also publishes the image as `edge`.

## Updates

Dependabot opens pull requests for new versions of the npm tools, the GitHub Actions and the Node base image once a week. Merge them when CI is green. A new base image is a `fix(deps)` and makes a patch release, so the image gets Node's security fixes.
