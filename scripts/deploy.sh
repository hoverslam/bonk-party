#!/usr/bin/env bash
# Test, build the image and push it to GitHub's container registry.
#
#   scripts/deploy.sh
#
# Needs `docker login ghcr.io` (a GitHub token with the write:packages scope).
set -euo pipefail

IMAGE="${IMAGE:-ghcr.io/hoverslam/bonk-party}"
SOURCE="${SOURCE:-https://github.com/hoverslam/bonk-party}"

cd "$(dirname "$0")/.."

# Never push a version that fails its tests.
npm test

# Tag with the commit as well as latest, so each pushed version can be found again.
TAG="$(git rev-parse --short HEAD)"
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  TAG="$TAG-dirty-$(date +%Y%m%d-%H%M%S)"  # uncommitted changes: not what the commit holds
fi

# The source label links the package to its repository on GitHub.
docker build --platform linux/amd64 \
  --label "org.opencontainers.image.source=$SOURCE" \
  -t "$IMAGE:$TAG" -t "$IMAGE:latest" .
docker push "$IMAGE:$TAG"
docker push "$IMAGE:latest"
echo "pushed $IMAGE:$TAG and $IMAGE:latest"
