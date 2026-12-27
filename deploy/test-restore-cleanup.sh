#!/usr/bin/env bash
# Isolated fake-Docker fault injection: no real database or production data.
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p -- "$work/bin" "$work/state" "$work/db" "$work/cancel"
touch "$work/test.env"
printf 'fake archive\n' > "$work/sample.dump"
(cd "$work" && sha256sum sample.dump > sample.dump.sha256)
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
action=''
for arg in "$@"; do
  if [[ "$arg" == *' psql -X '* ]]; then action=query; fi
  if [[ "$arg" == *' pg_restore -h '* ]]; then action=restore; fi
  if [[ "$arg" == *'CREATE DATABASE '* ]]; then action=create; fi
  if [[ "$arg" == *'DROP DATABASE '* ]]; then action=drop; fi
done
db=${@: -1}
case "$action" in
  create)
    printf '%s\n' "$db" >> "$FAKE_ROOT/started"
    flock -x "$FAKE_ROOT/lifecycle.lock" bash -c '
      [[ ! -e "$FAKE_ROOT/cancel/$1" ]] || exit 125
      flock -x "$FAKE_ROOT/postgres-session.lock" bash -c '\''
        sleep "${FAKE_CREATE_DELAY:-0}"
        touch "$FAKE_ROOT/db/$1"
      '\'' sh "$1"
    ' sh "$db"
    ;;
  drop)
    if [[ ${FAKE_DROP_FAIL:-0} == 1 ]]; then exit 1; fi
    flock -x "$FAKE_ROOT/lifecycle.lock" bash -c '
      touch "$FAKE_ROOT/cancel/$1"
      flock -x "$FAKE_ROOT/postgres-session.lock" rm -f -- "$FAKE_ROOT/db/$1"
    ' sh "$db"
    ;;
  restore|query) exit 0 ;;
  *) echo "Unexpected docker mock call: $*" >&2; exit 1 ;;
esac
MOCK
chmod +x "$work/bin/docker"
export PATH="$work/bin:$PATH" FAKE_ROOT="$work" PARTYSYNC_ENV_FILE="$work/test.env" STATE_DIR="$work/state"
restore="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/restore-check.sh"
fail() { echo "FAIL: $*" >&2; exit 1; }
wait_for_create() {
  local attempt
  for ((attempt=0; attempt<200; attempt++)); do
    [[ -s "$work/started" ]] && return 0
    sleep 0.02
  done
  fail 'creation was never invoked'
}
assert_clean() {
  local pending=()
  shopt -s nullglob
  pending=( "$work"/state/restore-check-active-partysync_restore_*_test )
  (( ${#pending[@]} == 0 )) || fail 'restore marker was not cleared'
  [[ ! -d "$work/state/restore-check-active" ]] || fail 'legacy marker was not cleared'
  [[ -z $(find "$work/db" -mindepth 1 -print -quit) ]] || fail 'disposable database remained'
}

# Normal creation, archive restore and cleanup.
bash "$restore" "$work/sample.dump"
assert_clean
: > "$work/started"

# SIGTERM during a delayed createdb: cleanup must wait for the creator.
FAKE_CREATE_DELAY=1 bash "$restore" "$work/sample.dump" > "$work/term.log" 2>&1 &
worker=$!
wait_for_create
if bash "$restore" "$work/sample.dump"; then fail 'concurrent manual restore was accepted'; fi
if bash "$restore" --cleanup-only; then fail 'manual cleanup entered while restore was active'; fi
kill -TERM "$worker"
wait "$worker" && fail 'SIGTERM unexpectedly succeeded' || true
assert_clean
: > "$work/started"

# SIGKILL the host while the detached container-side creator is still running.
# This simulates ExecStopPost entering --cleanup-only after the parent died.
FAKE_CREATE_DELAY=1 bash "$restore" "$work/sample.dump" > "$work/kill.log" 2>&1 &
worker=$!
wait_for_create
kill -KILL "$worker"
wait "$worker" 2>/dev/null && fail 'SIGKILL unexpectedly succeeded' || true
bash "$restore" --cleanup-only
assert_clean
: > "$work/started"

# A delayed creator that arrives AFTER cleanup sees a cancellation tombstone.
scratch="partysync_restore_12345_67890_test"
mkdir "$work/state/restore-check-active-$scratch"
(
  sleep 0.3
  flock -x "$work/lifecycle.lock" bash -c '
    [[ ! -e "$FAKE_ROOT/cancel/$1" ]] || exit 125
    touch "$FAKE_ROOT/db/$1"
  ' sh "$scratch"
) &
late=$!
bash "$restore" --cleanup-only
wait "$late" && fail 'cancelled delayed creator unexpectedly succeeded' || true
assert_clean

# A disconnected client can leave a PostgreSQL backend completing CREATE.
# A deletion must wait for that server operation, not just the docker flock.
scratch="partysync_restore_12345_67893_test"
mkdir "$work/state/restore-check-active-$scratch"
(
  flock -x "$work/postgres-session.lock" bash -c '
    touch "$FAKE_ROOT/server-started"
    sleep 0.35
    touch "$FAKE_ROOT/db/$1"
  ' sh "$scratch"
) &
server=$!
for ((attempt=0; attempt<200; attempt++)); do
  [[ -e "$work/server-started" ]] && break
  sleep 0.02
done
[[ -e "$work/server-started" ]] || fail 'server lock holder did not start'
bash "$restore" --cleanup-only
wait "$server"
assert_clean

# A crash immediately after mkdir cannot leave an unreadable marker.
mkdir "$work/state/restore-check-active-partysync_restore_12345_67891_test"
bash "$restore" --cleanup-only
assert_clean

# Compatibility: an old marker with an empty db file is safe to remove.
mkdir "$work/state/restore-check-active"
: > "$work/state/restore-check-active/db"
bash "$restore" --cleanup-only
assert_clean

# On failed drop, keep the marker so a retry cannot lose the DB.
scratch="partysync_restore_12345_67892_test"
mkdir "$work/state/restore-check-active-$scratch"
touch "$work/db/$scratch"
if FAKE_DROP_FAIL=1 bash "$restore" --cleanup-only; then fail 'failed drop was reported as success'; fi
[[ -d "$work/state/restore-check-active-$scratch" ]] || fail 'failed cleanup discarded its marker'
bash "$restore" --cleanup-only
assert_clean
echo 'PASS: restore cleanup, delayed creation, SIGTERM/SIGKILL, atomic markers, retry'
