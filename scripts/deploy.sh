#!/bin/bash
# Build and ship marcade.app from main only (#27). Refuses to deploy anything
# that is not a clean checkout of origin/main, so prod is always traceable to
# a merged commit; the commit is in the bundle (Help) and at /version.json.
# Usage: ./scripts/deploy.sh [namespace]   (default: marcade)
set -euo pipefail
NS="${1:-marcade}"
cd "$(dirname "$0")/.."

git fetch -q origin main
branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = main ] || { echo "refusing: on branch '$branch', deploy from main" >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "refusing: uncommitted changes" >&2; exit 1; }
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "refusing: HEAD is not origin/main (pull or push first)" >&2; exit 1; }

npm run build
commit=$(jq -r .commit dist/version.json)
[ "$commit" = "$(git rev-parse HEAD)" ] || { echo "refusing: dist/version.json says $commit" >&2; exit 1; }

rm -rf deploy/build-context
mkdir -p deploy/build-context
cp -r Dockerfile nginx dist deploy/build-context/
oc start-build marcade --from-dir=deploy/build-context --follow -n "$NS"

echo "deployed $commit — check: curl -s https://marcade.app/version.json"
