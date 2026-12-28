#!/usr/bin/env bash
# Container command variables must expand inside the container, not on the host.
# shellcheck disable=SC2016
set -euo pipefail
umask 077
repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
env_file=${PARTYSYNC_ENV_FILE:-$repo_root/deploy/.env.prod}
[[ -f "$env_file" ]] || { echo 'Production environment file is missing.' >&2; exit 1; }
compose=(docker compose --project-directory "$repo_root" --env-file "$env_file" -f "$repo_root/compose.prod.yaml")
# Read by the scripts that source this file.
# shellcheck disable=SC2034
backup_dir=${BACKUP_DIR:-$repo_root/deploy/backups}
# shellcheck disable=SC2034
state_dir=${STATE_DIR:-$repo_root/deploy/state}

# Read only the two backup settings. Environment variables override file values.
load_backup_settings() {
  local line key value retention='' hook='' erasures=''
  while IFS= read -r line || [[ -n "$line" ]]; do
    line=${line%$'\r'}
    if [[ "$line" =~ ^[[:blank:]]*(BACKUP_RETENTION_DAYS|BACKUP_EXPORT_HOOK|ERASURE_JOURNAL_DIR)[[:blank:]]*=(.*)$ ]]; then
      key=${BASH_REMATCH[1]}
      value=${BASH_REMATCH[2]}
      value=${value#"${value%%[![:blank:]]*}"}
      value=${value%"${value##*[![:blank:]]}"}
      case "$value" in
        \'*\') value=${value:1:${#value}-2} ;;
        \"*\") value=${value:1:${#value}-2} ;;
      esac
      case "$key" in
        BACKUP_RETENTION_DAYS) retention=$value ;;
        BACKUP_EXPORT_HOOK) hook=$value ;;
        ERASURE_JOURNAL_DIR) erasures=$value ;;
      esac
    fi
  done < "$env_file"
  BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS-${retention:-14}}
  BACKUP_EXPORT_HOOK=${BACKUP_EXPORT_HOOK-$hook}
  ERASURE_JOURNAL_DIR=${ERASURE_JOURNAL_DIR-$erasures}
}

# PostgreSQL credentials remain inside the explicitly authorized DB container.
app_query() {
  "${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$(cat /run/secrets/DB_PASSWORD)"; exec psql -X -h 127.0.0.1 -U "$APP_DB_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1 -c "$1"' sh "$1"
}
