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
  *' config --format json')
    backend=$BACKEND_RELEASE_IMAGE
    if [[ ${SCENARIO:-} == wrong-digest ]]; then backend=backend:mutable; fi
    printf '{"services":{"backend":{"image":"%s"},"reverse-proxy":{"image":"%s","environment":{"SITE_ADDRESS":"example.test"}}}}\n' "$backend" "$FRONTEND_RELEASE_IMAGE" ;;
  *' config --quiet'|*' pull backend reverse-proxy'|*' logs '*|*' ps') ;;
  'image inspect '*)
    if [[ ${SCENARIO:-} == wrong-image ]]; then
      echo 'mismatched revision'
    else
      image=${@: -1}
      echo "${image##*@} $IMAGE_TAG https://github.com/Dev-SSW/PartySync"
    fi ;;
  *' up '*postgres) ;;
  *' exec -T postgres '*) echo 0 ;;
  *' up '*backend*)
    printf '%s\n' "$IMAGE_TAG" > "$TEST_ROOT/backend"
    [[ ${SCENARIO:-} != partial ]] || exit 1
    printf '%s\n' "$IMAGE_TAG" > "$TEST_ROOT/reverse-proxy" ;;
  *' ps -aq '*) echo "${@: -1}" ;;
  *' ps -q backend') echo backend ;;
  *' ps -q reverse-proxy') echo reverse-proxy ;;
  'inspect --format {{.Image}} '*)
    if [[ ${SCENARIO:-} != wrong-running ]]; then
      image=$BACKEND_RELEASE_IMAGE
      if [[ ${*: -1} == reverse-proxy ]]; then image=$FRONTEND_RELEASE_IMAGE; fi
      echo "${image##*@}"
    fi ;;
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
run_deploy() {
  local backend web
  printf -v backend '%064d' 1
  printf -v web '%064d' 2
  bash "$script" "$1" "ghcr.io/dev-ssw/partysync-backend@sha256:$backend" "ghcr.io/dev-ssw/partysync-web@sha256:$web"
}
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
if bash "$script" "$a"; then exit 1; fi
run_deploy "$a"
assert_state success publish-state "$a" '' "$a" "$a"
if SCENARIO=wrong-digest run_deploy "$b"; then exit 1; fi
assert_state failed images "$a" '' "$a" "$a"
if SCENARIO=wrong-image run_deploy "$b"; then exit 1; fi
assert_state failed images "$a" '' "$a" "$a"
if SCENARIO=partial run_deploy "$b"; then exit 1; fi
assert_state failed internal-health "$a" '' "$b" "$a"
if SCENARIO=external run_deploy "$b"; then exit 1; fi
assert_state failed external-health "$a" '' "$b" "$b"
if SCENARIO=wrong-running run_deploy "$b"; then exit 1; fi
assert_state failed observed-health "$a" '' "$b" "$b"
run_deploy "$b"
assert_state success publish-state "$b" "$a" "$b" "$b"
if SCENARIO=external run_deploy "$c"; then exit 1; fi
assert_state failed external-health "$b" "$a" "$c" "$c"
[[ $(cat "$STATE_DIR/current") == "$b" && $(cat "$STATE_DIR/previous") == "$a" ]]
printf 'Deployment state checks passed.\n'
