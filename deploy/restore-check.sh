#!/usr/bin/env bash
# Container command variables must expand inside the container, not on the host.
# shellcheck disable=SC2016
set -euo pipefail
# shellcheck source=deploy/common.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"

# The marker enables a systemd ExecStopPost cleanup retry after a hard stop.
marker_dir="$state_dir/restore-check-active"
valid_scratch() { [[ "$1" =~ ^partysync_restore_[0-9]+_[0-9]+_test$ ]]; }
drop_scratch() {
  valid_scratch "$scratch" || { echo 'Refusing to remove a non-test database.' >&2; return 1; }
  if ! timeout --signal=TERM --kill-after=10s 90s "${compose[@]}" exec -T postgres sh -ec \
    'test "$1" != "$POSTGRES_DB"; export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec timeout -s TERM -k 10 60 dropdb -h 127.0.0.1 -U "$POSTGRES_USER" --force --if-exists "$1"' sh "$scratch"; then
    echo "Restore cleanup failed; disposable DB $scratch needs retry/manual inspection." >&2
    return 1
  fi
  if [[ -f "$marker_dir/db" ]]; then
    local marked
    IFS= read -r marked < "$marker_dir/db"
    [[ "$marked" == "$scratch" ]] || { echo 'Restore marker changed; manual inspection required.' >&2; return 1; }
    rm -f -- "$marker_dir/db"
    rmdir -- "$marker_dir"
  fi
}
if [[ ${1:-} == --cleanup-only ]]; then
  [[ -d "$marker_dir" ]] || exit 0
  if [[ ! -f "$marker_dir/db" ]]; then
    rmdir -- "$marker_dir"
    exit 0
  fi
  IFS= read -r scratch < "$marker_dir/db"
  valid_scratch "$scratch" || { echo 'Invalid restore marker; manual inspection required.' >&2; exit 1; }
  drop_scratch
  exit 0
fi

archive=${1:?Usage: bash deploy/restore-check.sh path-to-backup.dump}
[[ -f "$archive" && -f "$archive.sha256" ]] || { echo 'Backup/checksum is missing.' >&2; exit 1; }
(cd -- "$(dirname -- "$archive")" && sha256sum -c "${archive##*/}.sha256")
scratch="partysync_restore_$(date -u +%s)_$$_test"
valid_scratch "$scratch" || exit 1
mkdir -p -- "$state_dir"
# Atomic directory creation rejects concurrent checks and unclean prior attempts.
mkdir -m 0700 -- "$state_dir/restore-check-active" || {
  echo 'An earlier restore check still requires cleanup.' >&2
  exit 1
}
created=false
cleanup() {
  local status=$?
  trap - EXIT HUP INT TERM
  if [[ "$created" == true ]]; then
    if ! drop_scratch; then status=1; fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
printf '%s\n' "$scratch" > "$marker_dir/db"
created=true

# Bound both Docker CLI and container-side PostgreSQL. Reserve time for cleanup.
if ! timeout --signal=TERM --kill-after=10s 90s "${compose[@]}" exec -T postgres sh -ec \
  'test "$1" != "$POSTGRES_DB"; export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec timeout -s TERM -k 10 60 createdb -h 127.0.0.1 -U "$POSTGRES_USER" -O "$APP_DB_USER" "$1"' sh "$scratch"; then
  echo 'Creating the disposable database failed.' >&2
  exit 1
fi
if ! timeout --signal=TERM --kill-after=10s 21m "${compose[@]}" exec -T postgres sh -ec \
  'export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec timeout -s TERM -k 10 1200 pg_restore -h 127.0.0.1 -U "$POSTGRES_USER" --role="$APP_DB_USER" --dbname="$1" --no-owner --no-acl --single-transaction --exit-on-error' sh "$scratch" < "$archive"; then
  echo 'Restore failed or exceeded the 20-minute database timeout.' >&2
  exit 1
fi
if ! timeout --signal=TERM --kill-after=10s 90s "${compose[@]}" exec -T postgres sh -ec \
  'export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec timeout -s TERM -k 10 60 psql -X -h 127.0.0.1 -U "$POSTGRES_USER" -d "$1" -At -v ON_ERROR_STOP=1 -c "select count(*) from flyway_schema_history where success; select count(*) from groups; select count(*) from group_member;"' sh "$scratch"; then
  echo 'Restored database validation query failed.' >&2
  exit 1
fi
echo 'Restore succeeded in an isolated disposable test database; production data was not overwritten.'
