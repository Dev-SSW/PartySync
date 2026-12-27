#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=tools/ui-capture/publish-revision.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/publish-revision.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git init --quiet --bare "$work/origin"
git init --quiet "$work/client"
cd "$work/client"
git config user.email fixture@example.test
git config user.name Fixture
git remote add origin "$work/origin"
git switch --quiet -c main
git commit --quiet --allow-empty -m A
git push --quiet origin main
CAPTURE_SHA=$(git rev-parse HEAD)
latest_main
git commit --quiet --allow-empty -m B
git push --quiet origin main
if latest_main; then
  echo 'A stale screenshot revision was accepted.' >&2
  exit 1
fi
CAPTURE_SHA=$(git rev-parse HEAD)
latest_main
latest_main # Rerunning the latest revision is supported.
echo 'Screenshot revision checks passed.'
