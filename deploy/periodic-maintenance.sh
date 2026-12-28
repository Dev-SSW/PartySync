#!/usr/bin/env bash
# Scheduled maintenance on the existing OCI instance. No production DB restore.
set -euo pipefail
umask 077
export LC_ALL=C

mode=${1:-}
case "$mode" in
  backup|verify|verify-cleanup) ;;
  *) echo "Usage: periodic-maintenance.sh backup|verify|verify-cleanup" >&2; exit 2 ;;
esac

root=/opt/partysync
state_dir="$root/shared/state"
backup_dir="$root/shared/backups"
state_file="$state_dir/current"
env_file="$root/shared/.env.prod"

[[ -f "$env_file" && -s "$state_file" ]] || {
  echo "Production environment or successful-release marker is missing." >&2
  exit 1
}
mkdir -p -- "$backup_dir"
# Share the exact lock used by deploy.sh. Select the release AFTER obtaining it.
exec 9>"$state_dir/deploy.lock"
flock -w "$([[ "$mode" == verify-cleanup ]] && echo 30 || echo 300)" 9 || {
  echo "Another deployment or maintenance task holds the lock." >&2
  exit 1
}
read -r sha < "$state_file"
[[ "$sha" =~ ^[a-f0-9]{40}$ ]] || { echo "Invalid deployed SHA." >&2; exit 1; }
if [[ "$mode" != verify-cleanup && -f "$state_dir/deployment.json" ]]; then
  python3 - "$state_dir/deployment.json" "$sha" <<'PY' || {
import json
import sys

with open(sys.argv[1], encoding="utf-8") as stream:
    state = json.load(stream)
sha = sys.argv[2]
expected = f"{sha} running healthy"
sys.exit(0 if state.get("result") == "success" and state.get("current") == sha
         and state.get("backend") == expected and state.get("reverse_proxy") == expected else 1)
PY
    echo "Deployment state does not confirm a healthy running release." >&2
    exit 1
  }
fi
release="$root/releases/$sha"
[[ -f "$release/deploy/backup.sh" && -f "$release/deploy/restore-check.sh" ]] || {
  echo "Required maintenance scripts are missing from the deployed release." >&2
  exit 1
}
export PARTYSYNC_ENV_FILE="$env_file"
export BACKUP_DIR="$backup_dir"
export STATE_DIR="$state_dir"
export IMAGE_TAG="$sha"

if [[ "$mode" == verify-cleanup ]]; then
  bash "$release/deploy/restore-check.sh" --cleanup-only
  exit 0
fi

free_kb() {
  df -Pk -- "$1" | awk 'END {print $4}'
}
require_disk_kb() {
  local available
  available=$(free_kb "$1")
  if ! [[ "$available" =~ ^[0-9]+$ ]] || (( available < $2 )); then
    echo "Insufficient disk space for safe maintenance." >&2
    exit 1
  fi
}
require_disk_kb "$backup_dir" 524288  # >= 512 MiB available for dump

if [[ "$mode" == backup ]]; then
  bash "$release/deploy/backup.sh"
  exit 0
fi

# The offline erasure replay container can use up to 512 MiB.
available_mem_kb=$(awk '$1=="MemAvailable:" {print $2}' /proc/meminfo)
if ! [[ "$available_mem_kb" =~ ^[0-9]+$ ]] || (( available_mem_kb < 524288 )); then
  echo "Less than 512 MiB available RAM; skip isolated restore and erasure replay." >&2
  exit 1
fi

docker_root=$(docker info --format '{{.DockerRootDir}}')
[[ -d "$docker_root" ]] || { echo "Docker data directory unavailable." >&2; exit 1; }
require_disk_kb "$docker_root" 1048576 # >= 1 GiB in the DB volume filesystem

shopt -s nullglob
archives=( "$backup_dir"/partysync-*.dump )
archive=
for ((index=${#archives[@]}-1; index>=0; index--)); do
  candidate=${archives[index]}
  if [[ -f "$candidate.sha256" ]]; then
    archive=$candidate
    break
  fi
done
[[ -n "$archive" ]] || { echo "No complete backups available to verify." >&2; exit 1; }
age=$(( $(date +%s) - $(stat -c %Y -- "$archive") ))
(( age >= 0 && age <= 172800 )) || {
  echo "Latest backup is older than 48 hours; declining stale restore check." >&2
  exit 1
}
size=$(stat -c %s -- "$archive")
(( size > 0 && size <= 33554432 )) || {
  echo "Backup exceeds automatic restore size limit (32 MiB); manual review required." >&2
  exit 1
}
exec bash "$release/deploy/restore-check.sh" "$archive"
