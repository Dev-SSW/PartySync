#!/usr/bin/env bash
set -euo pipefail
backup="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/backup.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin" "$work/backups" "$work/journal"
export PATH="$work/bin:$PATH" BACKUP_DIR="$work/backups" PARTYSYNC_ENV_FILE="$work/test.env"
export ERASURE_JOURNAL_DIR="$work/journal"
printf '1\t11111111-1111-4111-8111-111111111111\t1970-01-01T00:00:00Z\t0\t0\t0\n' > "$ERASURE_JOURNAL_DIR/journal.tsv"
unset BACKUP_RETENTION_DAYS BACKUP_EXPORT_HOOK
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *"run --rm --no-deps -T --user 10001:10001"*"--entrypoint head erasure-checkpoint -n 1 /run/partysync-erasure/journal.tsv"*)
    [[ "$*" == *"$ERASURE_JOURNAL_DIR:/run/partysync-erasure:ro"* && ${FAIL_HISTORY:-0} == 0 ]] && head -n 1 "$ERASURE_JOURNAL_DIR/journal.tsv" ;;
  *pg_dump*) [[ ${FAIL_DUMP:-0} == 0 ]] && printf 'test archive\n' ;;
  *pg_restore*) [[ ${FAIL_RESTORE_LIST:-0} == 0 ]] && cat >/dev/null ;;
  *) exit 1 ;;
esac
MOCK
cat > "$work/bin/export-test" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ -f "$1" && -f "$2" ]]
cd -- "$(dirname -- "$1")"
sha256sum -c "${2##*/}"
[[ ${FAIL_EXPORT:-0} == 0 ]]
MOCK
chmod +x "$work/bin/docker" "$work/bin/export-test"
touch -t 200001010000 "$BACKUP_DIR/partysync-old.dump" "$BACKUP_DIR/partysync-old.dump.sha256"
printf 'BACKUP_RETENTION_DAYS=2\nBACKUP_EXPORT_HOOK="%s"\n' "$work/bin/export-test" > "$PARTYSYNC_ENV_FILE"
bash "$backup"
[[ ! -e "$BACKUP_DIR/partysync-old.dump" ]]
shopt -s nullglob
archives=("$BACKUP_DIR"/partysync-*.dump)
[[ ${#archives[@]} == 1 ]]
[[ -s "${archives[0]}.erasures" && -s "${archives[0]}.erasures.sha256" ]]
for setting in FAIL_HISTORY FAIL_DUMP FAIL_RESTORE_LIST; do
  if env "$setting=1" bash "$backup"; then exit 1; fi
  archives=("$BACKUP_DIR"/partysync-*.dump)
  pending=("$BACKUP_DIR"/.pending.*)
  [[ ${#archives[@]} == 1 && ${#pending[@]} == 0 ]]
done
previous=${archives[0]}
touch -t 200001010000 "$previous" "$previous.sha256"
printf 'expired\n' > "$BACKUP_DIR/partysync-expired.dump"
touch -t 200001010000 "$BACKUP_DIR/partysync-expired.dump"
if FAIL_EXPORT=1 bash "$backup"; then exit 1; fi
archives=("$BACKUP_DIR"/partysync-*.dump)
[[ ${#archives[@]} == 2 ]]
[[ -s "$previous" && -s "$previous.sha256" && ! -e "$BACKUP_DIR/partysync-expired.dump" ]]
# Repeated failures continue applying retention and reporting the export error.
if FAIL_EXPORT=1 bash "$backup"; then exit 1; fi
[[ -s "$previous" && -s "$previous.sha256" ]]
bash "$backup"
[[ ! -e "$previous" && ! -e "$previous.sha256" ]]
printf 'BACKUP_RETENTION_DAYS=0\n' > "$PARTYSYNC_ENV_FILE"
if bash "$backup"; then exit 1; fi
# Write a literal expression into the settings file.
# shellcheck disable=SC2016
printf 'BACKUP_EXPORT_HOOK=$(touch %s)\n' "$work/executed" > "$PARTYSYNC_ENV_FILE"
if bash "$backup"; then exit 1; fi
[[ ! -e "$work/executed" ]]
BACKUP_EXPORT_HOOK='' bash "$backup"
printf 'Backup settings and publication checks passed.\n'
