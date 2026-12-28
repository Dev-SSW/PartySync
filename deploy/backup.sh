#!/usr/bin/env bash
# Container command variables must expand inside the container, not on the host.
# shellcheck disable=SC2016
set -euo pipefail
# shellcheck source=deploy/common.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
load_backup_settings
[[ "$ERASURE_JOURNAL_DIR" == /* ]] ||
  { echo 'Independent erasure history is not available.' >&2; exit 1; }
days=$BACKUP_RETENTION_DAYS
[[ "$days" =~ ^[1-9][0-9]{0,3}$ ]] || { echo 'Invalid retention days.' >&2; exit 1; }
if [[ -n "$BACKUP_EXPORT_HOOK" ]]; then
  [[ "$BACKUP_EXPORT_HOOK" == /* && -f "$BACKUP_EXPORT_HOOK" && -x "$BACKUP_EXPORT_HOOK" ]] ||
    { echo 'Backup export hook must be an absolute path to an executable file.' >&2; exit 1; }
fi
mkdir -p -- "$backup_dir"
chmod 700 -- "$backup_dir"
if [[ "$OSTYPE" == linux* ]]; then
  exec 8>"$backup_dir/.backup.lock"
  flock -n 8 || { echo 'Another backup is running.' >&2; exit 1; }
fi
export LC_ALL=C
shopt -s nullglob
prior=("$backup_dir"/partysync-*.dump)
last_good="$backup_dir/.last-good"
temporary=$(mktemp "$backup_dir/.pending.XXXXXX")
checksum="$temporary.sha256"
marker_temp="$temporary.last-good"
history="$temporary.erasures"
history_checksum="$temporary.erasures.sha256"
archive=
trap 'rm -f -- "$temporary" "$checksum" "$marker_temp" "$history" "$history_checksum"; if [[ -n "$archive" && ! -f "$archive" ]]; then rm -f -- "$archive.sha256" "$archive.erasures" "$archive.erasures.sha256"; fi' EXIT
started=$(date -u +%Y%m%dT%H%M%SZ)
# Use the already-pulled release image, not the running backend.
# Override the journal mount read-only.
export ERASURE_JOURNAL_DIR
"${compose[@]}" run --rm --no-deps -T --user 10001:10001 \
  --volume "$ERASURE_JOURNAL_DIR:/run/partysync-erasure:ro" \
  --entrypoint head erasure-checkpoint -n 1 /run/partysync-erasure/journal.tsv > "$history"
test -s "$history"
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$(cat /run/secrets/DB_PASSWORD)"; exec pg_dump -h 127.0.0.1 -U "$APP_DB_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' > "$temporary"
test -s "$temporary"
"${compose[@]}" exec -T postgres pg_restore --list < "$temporary" > /dev/null
archive="$backup_dir/partysync-$started-${temporary##*.}.dump"
digest=$(sha256sum < "$temporary")
printf '%s  %s\n' "${digest%% *}" "${archive##*/}" > "$checksum"
history_digest=$(sha256sum < "$history")
printf '%s  %s\n' "${history_digest%% *}" "${archive##*/}.erasures" > "$history_checksum"
cat -- "$history_checksum" >> "$checksum"
# Consumers discover archives by dump filename. Publish that name only after its checksum.
mv -- "$history" "$archive.erasures"
mv -- "$history_checksum" "$archive.erasures.sha256"
mv -- "$checksum" "$archive.sha256"
mv -- "$temporary" "$archive"
# Optional executable supplied by the operator, e.g. encrypted off-server upload.
export_result=0
if [[ -n ${BACKUP_EXPORT_HOOK:-} ]]; then
  "$BACKUP_EXPORT_HOOK" "$archive.erasures" "$archive.erasures.sha256" 8>&- || export_result=$?
  if ((export_result == 0)); then
    "$BACKUP_EXPORT_HOOK" "$archive" "$archive.sha256" 8>&- || export_result=$?
  fi
fi
# Retention is safe only after publishing a complete local backup. During an
# export failure keep the previous usable local pair as well as the new pair.
(cd -- "$backup_dir" && sha256sum --status -c "${archive##*/}.sha256")
keep=(-name "${archive##*/}" -o -name "${archive##*/}.sha256" -o -name "${archive##*/}.erasures" -o -name "${archive##*/}.erasures.sha256")
if ((export_result != 0)); then
  previous=
  if [[ -f "$last_good" ]]; then
    IFS= read -r name < "$last_good" || name=
    if [[ "$name" =~ ^partysync-[0-9]{8}T[0-9]{6}Z-[a-zA-Z0-9]+\.dump$ &&
          -f "$backup_dir/$name" && -f "$backup_dir/$name.sha256" ]] &&
       (cd -- "$backup_dir" && sha256sum --status -c "$name.sha256"); then
      previous="$backup_dir/$name"
    fi
  fi
  if [[ -z "$previous" ]]; then
    for ((i=${#prior[@]}-1; i>=0; i--)); do
      candidate=${prior[i]}
      if [[ "${candidate##*/}" =~ ^partysync-[0-9]{8}T[0-9]{6}Z-[a-zA-Z0-9]+\.dump$ &&
            -f "$candidate.sha256" && ( -z "$previous" || "$candidate" -nt "$previous" ) ]] &&
         (cd -- "$backup_dir" && sha256sum --status -c "${candidate##*/}.sha256"); then
        previous=$candidate
      fi
    done
  fi
  if [[ -n "$previous" ]]; then
    keep+=(-o -name "${previous##*/}" -o -name "${previous##*/}.sha256" -o -name "${previous##*/}.erasures" -o -name "${previous##*/}.erasures.sha256")
    printf '%s\n' "${previous##*/}" > "$marker_temp"
    mv -- "$marker_temp" "$last_good"
  fi
else
  printf '%s\n' "${archive##*/}" > "$marker_temp"
  mv -- "$marker_temp" "$last_good"
fi
find "$backup_dir" -maxdepth 1 -type f \( -name 'partysync-*.dump' -o -name 'partysync-*.dump.sha256' -o -name 'partysync-*.dump.erasures' -o -name 'partysync-*.dump.erasures.sha256' \) \
  ! \( "${keep[@]}" \) -mtime "+$days" -delete
if ((export_result != 0)); then
  echo 'Backup export failed. Verified local backup kept and retention applied.' >&2
  exit "$export_result"
fi
printf 'Backup created: %s\n' "$archive"
