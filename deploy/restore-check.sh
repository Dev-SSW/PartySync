#!/usr/bin/env bash
# Container command variables must expand inside the container, not on the host.
# shellcheck disable=SC2016
set -euo pipefail
# shellcheck source=deploy/common.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"

# Keep the DB name in the directory name: mkdir is atomic, so no empty or
# partially written marker can make an unknown database untraceable.
marker_prefix="$state_dir/restore-check-active-"
legacy_marker="$state_dir/restore-check-active"
valid_scratch() { [[ "$1" =~ ^partysync_restore_[0-9]+_[0-9]+_(bounded_)?test$ ]]; }

drop_scratch() {
  local scratch=$1 marker_dir=$2
  valid_scratch "$scratch" || { echo 'Refusing to remove a non-test database.' >&2; return 1; }
  # Container flock excludes late starts; PostgreSQL advisory locks exclude
  # work still running server-side after its client exits. The cancellation
  # tombstone prevents a late creator from starting after cleanup.
  if ! timeout --signal=TERM --kill-after=10s 150s "${compose[@]}" exec -T postgres \
    timeout -s TERM -k 10 125 flock -x /tmp/partysync-restore-lifecycle.lock sh -ec '
      test "$1" != "$POSTGRES_DB"
      touch "/tmp/partysync-restore-cancel-$1"
      # Only bounded creators reject their own expired request while holding this lock.
      cutoff=$(($(date +%s) - 600))
      watermark=/tmp/partysync-restore-expired-through
      if [ -f "$watermark" ]; then
        IFS= read -r prior < "$watermark"
        case "$prior" in ""|*[!0-9]*) exit 1 ;; esac
        if [ "$prior" -gt "$cutoff" ]; then cutoff=$prior; fi
      fi
      printf "%s\n" "$cutoff" > "$watermark.next"
      mv -- "$watermark.next" "$watermark"
      for tombstone in /tmp/partysync-restore-cancel-partysync_restore_*_bounded_test; do
        [ -f "$tombstone" ] || continue
        stamp=${tombstone#/tmp/partysync-restore-cancel-partysync_restore_}
        stamp=${stamp%%_*}
        case "$stamp" in ""|*[!0-9]*) continue ;; esac
        if [ "$stamp" -le "$cutoff" ]; then rm -f -- "$tombstone"; fi
      done
      # The PostgreSQL session lock is held by the backend executing DROP, not
      # only by this docker/psql client. If CREATE outlives a disconnected
      # client, DROP waits until the server-side CREATE really finishes.
      case "$APP_DB_USER" in ""|*[!a-zA-Z0-9_]*) exit 1;; esac
      export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"
      export PGOPTIONS="-c statement_timeout=90000"
      exec timeout -s TERM -k 10 110 psql -X -h 127.0.0.1 -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 \
        -c "SELECT pg_advisory_lock(23177, 12209)" \
        -c "DROP DATABASE IF EXISTS \"$1\" WITH (FORCE)"
    ' sh "$scratch" 8>&-; then
    echo "Restore cleanup failed; disposable DB $scratch is tracked by $marker_dir." >&2
    return 1
  fi
  if [[ "$marker_dir" == "$legacy_marker" ]]; then
    # Compatibility with the previous marker layout. An empty marker means
    # termination before createdb was launched; no test DB can have been made.
    rm -f -- "$marker_dir/db"
    rmdir -- "$marker_dir"
  else
    [[ "$marker_dir" == "$marker_prefix$scratch" && -d "$marker_dir" && ! -L "$marker_dir" ]] || return 1
    rmdir -- "$marker_dir"
  fi
}
cleanup_pending() {
  local marker scratch
  shopt -s nullglob
  local markers=( "$state_dir"/restore-check-active-partysync_restore_*_test )
  if [[ -d "$legacy_marker" ]]; then
    if [[ ! -s "$legacy_marker/db" ]]; then
      # This can only be left by termination before the old createdb call.
      rm -f -- "$legacy_marker/db"
      rmdir -- "$legacy_marker"
    else
      IFS= read -r scratch < "$legacy_marker/db" || true
      valid_scratch "${scratch:-}" || { echo 'Invalid legacy restore marker.' >&2; return 1; }
      drop_scratch "$scratch" "$legacy_marker" || return 1
    fi
  fi
  for marker in "${markers[@]}"; do
    [[ -d "$marker" && ! -L "$marker" ]] || { echo 'Invalid restore marker.' >&2; return 1; }
    scratch=${marker#"$marker_prefix"}
    valid_scratch "$scratch" || { echo 'Invalid restore marker name.' >&2; return 1; }
    drop_scratch "$scratch" "$marker" || return 1
  done
}
mkdir -p -- "$state_dir"
# Scheduled commands also hold the deployment lock. Direct restore checks
# share this lock so the pending-marker check and its creation cannot race.
if [[ "$OSTYPE" == linux* ]]; then
  exec 8>"$state_dir/restore-check.lock"
  flock -n 8 || { echo 'Another restore check or cleanup is running.' >&2; exit 1; }
fi
if [[ ${1:-} == --cleanup-only ]]; then
  cleanup_pending
  exit 0
fi

archive=${1:?Usage: bash deploy/restore-check.sh path-to-backup.dump}
if [[ "$OSTYPE" == msys* ]]; then archive=${archive//\\//}; fi
[[ -f "$archive" && -f "$archive.sha256" && -f "$archive.erasures" && -f "$archive.erasures.sha256" ]] ||
  { echo 'Backup or erasure evidence is missing.' >&2; exit 1; }
(cd -- "$(dirname -- "$archive")" && sha256sum -c "${archive##*/}.sha256")
(cd -- "$(dirname -- "$archive")" && sha256sum -c "${archive##*/}.erasures.sha256")
[[ "${archive##*/}" =~ ^partysync-([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z-[a-zA-Z0-9]+\.dump$ ]] ||
  { echo 'Backup start time could not be determined.' >&2; exit 1; }
backup_start="${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]}T${BASH_REMATCH[4]}:${BASH_REMATCH[5]}:${BASH_REMATCH[6]}Z"
IFS=$'\t' read -r format stream oldest retired retired_committed count < "$archive.erasures"
[[ "$format" == 1 && "$stream" =~ ^[0-9a-f-]{36}$ && "$oldest" == *Z &&
   "$retired" =~ ^[0-9]{1,15}$ && "$retired_committed" =~ ^[0-9]{1,15}$ && "$count" =~ ^[0-9]{1,15}$ ]] ||
  { echo 'Invalid backup erasure checkpoint.' >&2; exit 1; }
sequence=$((10#$retired + 10#$count))
scratch="partysync_restore_$(date -u +%s)_$$_bounded_test"
valid_scratch "$scratch" || exit 1
shopt -s nullglob
pending=( "$state_dir"/restore-check-active-partysync_restore_*_test )
[[ ! -e "$legacy_marker" && ${#pending[@]} -eq 0 ]] || {
  echo 'An earlier restore check requires cleanup before the next run.' >&2
  exit 1
}
marker_dir="$marker_prefix$scratch"
mkdir -m 0700 -- "$marker_dir"
cleanup() {
  local status=$?
  trap - EXIT HUP INT TERM
  if ! drop_scratch "$scratch" "$marker_dir"; then status=1; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# The container-side lock also protects the tombstone check. The PostgreSQL
# backend holds its own advisory lock for the full CREATE DATABASE statement,
# even if the docker/psql client is killed before server work finishes.
if ! timeout --signal=TERM --kill-after=10s 90s "${compose[@]}" exec -T postgres \
  timeout -s TERM -k 10 75 flock -x /tmp/partysync-restore-lifecycle.lock sh -ec '
    test "$1" != "$POSTGRES_DB"
    started=${1#partysync_restore_}
    started=${started%%_*}
    cutoff=$(($(date +%s) - 600))
    watermark=/tmp/partysync-restore-expired-through
    if [ -f "$watermark" ]; then
      IFS= read -r prior < "$watermark"
      case "$prior" in ""|*[!0-9]*) exit 1 ;; esac
      if [ "$prior" -gt "$cutoff" ]; then cutoff=$prior; fi
    fi
    test "$started" -gt "$cutoff" || {
      echo "Restore creation request expired." >&2
      exit 125
    }
    test ! -e "/tmp/partysync-restore-cancel-$1" || {
      echo "Restore creation was cancelled." >&2
      exit 125
    }
    # Each -c runs as a separate statement in one psql session. CREATE
    # DATABASE cannot run in a transaction, so no --single-transaction.
    # Keep the server-side session-level lock until CREATE completes or
    # its backend session ends, including after a client timeout.
    case "$APP_DB_USER" in ""|*[!a-zA-Z0-9_]*) exit 1;; esac
    export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"
    export PGOPTIONS="-c statement_timeout=75000"
    exec timeout -s TERM -k 10 70 psql -X -h 127.0.0.1 -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 \
      -c "SELECT pg_advisory_lock(23177, 12209)" \
      -c "CREATE DATABASE \"$1\" OWNER \"$APP_DB_USER\""
  ' sh "$scratch" 8>&-; then
  echo 'Creating the disposable database failed or was cancelled.' >&2
  exit 1
fi
if ! timeout --signal=TERM --kill-after=10s 21m "${compose[@]}" exec -T postgres sh -ec \
  'export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec timeout -s TERM -k 10 1200 pg_restore -h 127.0.0.1 -U "$POSTGRES_USER" --role="$APP_DB_USER" --dbname="$1" --no-owner --no-acl --single-transaction --exit-on-error' sh "$scratch" < "$archive" 8>&-; then
  echo 'Restore failed or exceeded the 20-minute database timeout.' >&2
  exit 1
fi
if ! timeout --signal=TERM --kill-after=10s 90s "${compose[@]}" exec -T postgres sh -ec \
  'export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec timeout -s TERM -k 10 60 psql -X -h 127.0.0.1 -U "$POSTGRES_USER" -d "$1" -At -v ON_ERROR_STOP=1 -c "select count(*) from flyway_schema_history where success; select count(*) from groups; select count(*) from group_member;"' sh "$scratch" 8>&-; then
  echo 'Restored database validation query failed.' >&2
  exit 1
fi
if ! timeout --signal=TERM --kill-after=10s 10m "${compose[@]}" run --rm --no-deps --pull never \
  -e "POSTGRES_DB=$scratch" erasure-recovery --app.erasure.mode=replay "--app.erasure.boundary=$backup_start" \
  "--app.erasure.backup-stream=$stream" "--app.erasure.backup-sequence=$sequence" 8>&-; then
  echo 'Account erasure replay or verification failed. Do not resume service from this restore.' >&2
  exit 1
fi
echo 'Restore succeeded in an isolated disposable test database; production data was not overwritten.'
