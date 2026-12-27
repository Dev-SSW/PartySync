#!/usr/bin/env bash
# Container command variables must expand inside the container, not on the host.
# shellcheck disable=SC2016
set -euo pipefail
# shellcheck source=deploy/common.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
load_backup_settings
days=$BACKUP_RETENTION_DAYS
[[ "$days" =~ ^[1-9][0-9]{0,3}$ ]] || { echo 'Invalid retention days.' >&2; exit 1; }
if [[ -n "$BACKUP_EXPORT_HOOK" ]]; then
  [[ "$BACKUP_EXPORT_HOOK" == /* && -f "$BACKUP_EXPORT_HOOK" && -x "$BACKUP_EXPORT_HOOK" ]] ||
    { echo 'Backup export hook must be an absolute path to an executable file.' >&2; exit 1; }
fi
mkdir -p -- "$backup_dir"
chmod 700 -- "$backup_dir"
temporary=$(mktemp "$backup_dir/.pending.XXXXXX")
checksum="$temporary.sha256"
archive=
trap 'rm -f -- "$temporary" "$checksum"; if [[ -n "$archive" && ! -f "$archive" ]]; then rm -f -- "$archive.sha256"; fi' EXIT
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$(cat /run/secrets/DB_PASSWORD)"; exec pg_dump -h 127.0.0.1 -U "$APP_DB_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' > "$temporary"
test -s "$temporary"
"${compose[@]}" exec -T postgres pg_restore --list < "$temporary" > /dev/null
archive="$backup_dir/partysync-$(date -u +%Y%m%dT%H%M%SZ)-${temporary##*.}.dump"
digest=$(sha256sum < "$temporary")
printf '%s  %s\n' "${digest%% *}" "${archive##*/}" > "$checksum"
# Consumers discover archives by dump filename. Publish that name only after its checksum.
mv -- "$checksum" "$archive.sha256"
mv -- "$temporary" "$archive"
# Optional executable supplied by the operator, e.g. encrypted off-server upload.
if [[ -n ${BACKUP_EXPORT_HOOK:-} ]]; then
  "$BACKUP_EXPORT_HOOK" "$archive" "$archive.sha256"
fi
# Only dated backup artifacts in this private backup directory are eligible for retention.
find "$backup_dir" -maxdepth 1 -type f \( -name 'partysync-*.dump' -o -name 'partysync-*.dump.sha256' \) -mtime "+$days" -delete
printf 'Backup created: %s\n' "$archive"
