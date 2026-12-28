#!/usr/bin/env bash
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export PATH="$work:$PATH"
TEST_SHA=$(git rev-parse HEAD)
export TEST_SHA
verify="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/verify-ci.sh"
cat > "$work/gh" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ "$*" == *'repos/Dev-SSW/PartySync/actions/workflows/ci.yml/runs'* ]]
[[ "$*" == *"head_sha=$TEST_SHA"* ]]
sha=$TEST_SHA repo=Dev-SSW/PartySync event=push status=completed conclusion=success
case "$TEST_CASE" in
  wrong-sha) sha=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ;;
  fork) repo=Other/PartySync ;;
  pull-request) event=pull_request ;;
  ongoing) status=in_progress ;;
  failure|cancelled) conclusion=$TEST_CASE ;;
  missing) echo '[{"workflow_runs":[]}]'; exit 0 ;;
  error) exit 1 ;;
esac
printf '[{"workflow_runs":[{"id":17,"head_sha":"%s","head_branch":"main","head_repository":{"full_name":"%s"},"event":"%s","status":"%s","conclusion":"%s"}]}]\n' "$sha" "$repo" "$event" "$status" "$conclusion"
MOCK
chmod +x "$work/gh"
TEST_CASE=success bash "$verify" "$TEST_SHA" Dev-SSW/PartySync
TEST_CASE=success bash "$verify" "$TEST_SHA" Dev-SSW/PartySync 17
if TEST_CASE=success bash "$verify" "$TEST_SHA" Dev-SSW/PartySync 18 2>/dev/null; then exit 1; fi
for test_case in wrong-sha fork pull-request ongoing failure cancelled missing error; do
  if TEST_CASE="$test_case" bash "$verify" "$TEST_SHA" Dev-SSW/PartySync 2>/dev/null; then
    echo "CI verification incorrectly accepted $test_case" >&2
    exit 1
  fi
done
printf 'Exact revision CI checks passed.\n'
