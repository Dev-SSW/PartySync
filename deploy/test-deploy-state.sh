#!/usr/bin/env bash
set -euo pipefail
script="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/deploy.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin" "$work/state"
export PATH="$work/bin:$PATH" PARTYSYNC_ENV_FILE="$work/test.env" STATE_DIR="$work/state" TEST_ROOT="$work"
touch "$PARTYSYNC_ENV_FILE"
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *' config --format json') echo '{"services":{"backend":{"image":"backend"},"reverse-proxy":{"image":"web","environment":{"SITE_ADDRESS":"example.test"}}}}' ;;
  *' config --quiet'|*' pull backend reverse-proxy'|*' logs '*|*' ps') ;;
  'image inspect '*)
    if [[ ${SCENARIO:-} == wrong-image ]]; then
      echo 'mismatched revision'
    else
      echo "$IMAGE_TAG https://github.com/Dev-SSW/PartySync"
    fi ;;
  *' up '*postgres) ;;
  *' exec -T postgres '*) echo 0 ;;
  *' up '*backend*)
    printf '%s\n' "$IMAGE_TAG" > "$TEST_ROOT/backend"
    [[ ${SCENARIO:-} != partial ]] || exit 1
    printf '%s\n' "$IMAGE_TAG" > "$TEST_ROOT/reverse-proxy" ;;
  *' ps -aq '*) echo "${@: -1}" ;;
  *' ps -q backend') echo backend ;;
  'inspect '*)
    service=${@: -1}
    printf '%s running healthy\n' "$(cat "$TEST_ROOT/$service")" ;;
  *) echo "Unexpected mock Docker action: $*" >&2; exit 1 ;;
esac
MOCK
cat > "$work/bin/curl" <<'MOCK'
#!/usr/bin/env bash
[[ ${SCENARIO:-} != external ]]
MOCK
chmod +x "$work/bin/docker" "$work/bin/curl"
a=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
b=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
c=cccccccccccccccccccccccccccccccccccccccc
assert_state() {
  python3 - "$STATE_DIR/deployment.json" "$@" <<'PY'
import json
import sys

path, result, phase, current, previous, backend, proxy = sys.argv[1:]
with open(path, encoding="utf-8") as stream:
    state = json.load(stream)
assert (state["result"], state["phase"], state["current"], state["previous"]) == (result, phase, current, previous), state
assert state["backend"] == f"{backend} running healthy", state
assert state["reverse_proxy"] == f"{proxy} running healthy", state
PY
}
bash "$script" "$a"
assert_state success publish-state "$a" '' "$a" "$a"
if SCENARIO=wrong-image bash "$script" "$b"; then exit 1; fi
assert_state failed images "$a" '' "$a" "$a"
if SCENARIO=partial bash "$script" "$b"; then exit 1; fi
assert_state failed internal-health "$a" '' "$b" "$a"
if SCENARIO=external bash "$script" "$b"; then exit 1; fi
assert_state failed external-health "$a" '' "$b" "$b"
bash "$script" "$b"
assert_state success publish-state "$b" "$a" "$b" "$b"
if SCENARIO=external bash "$script" "$c"; then exit 1; fi
assert_state failed external-health "$b" "$a" "$c" "$c"
[[ $(cat "$STATE_DIR/current") == "$b" && $(cat "$STATE_DIR/previous") == "$a" ]]
printf 'Deployment state checks passed.\n'
