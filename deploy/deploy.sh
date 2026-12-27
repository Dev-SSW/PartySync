#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=deploy/common.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
tag=${1:?Usage: bash deploy/deploy.sh verified-main-commit-sha}
[[ "$tag" =~ ^[a-f0-9]{40}$ ]] || { echo 'Use a full verified commit SHA.' >&2; exit 1; }
export IMAGE_TAG=$tag
mkdir -p -- "$state_dir"
exec 9>"$state_dir/deploy.lock"
flock -n 9 || { echo 'Another deployment is running.' >&2; exit 1; }
current=
previous=
if [[ -s "$state_dir/current" ]]; then read -r current < "$state_dir/current"; fi
if [[ -s "$state_dir/previous" ]]; then read -r previous < "$state_dir/previous"; fi
phase=configuration
write_state() {
  local result=$1 temporary
  temporary=$(mktemp "$state_dir/.deployment.XXXXXX") || return
  python3 - "$result" "$phase" "$tag" "$current" "$previous" "$backend_state" "$proxy_state" > "$temporary" <<'PY' || return
import json
import sys

result, phase, target, current, previous, backend, proxy = sys.argv[1:]
json.dump(dict(result=result, phase=phase, target=target, current=current, previous=previous,
               backend=backend, reverse_proxy=proxy), sys.stdout)
print()
PY
  mv -- "$temporary" "$state_dir/deployment.json"
}
observe() {
  local service=$1 id
  id=$("${compose[@]}" ps -aq "$service" 2>/dev/null) || return
  [[ -n "$id" ]] || return
  docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2>/dev/null
}
finish() {
  local result=$?
  if ((result != 0)); then
    backend_state=$(observe backend) || backend_state=unknown
    proxy_state=$(observe reverse-proxy) || proxy_state=unknown
    write_state failed || echo 'Failed to record deployment state.' >&2
  fi
}
backend_state=unknown
proxy_state=unknown
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
write_state running
"${compose[@]}" config --quiet
site=$("${compose[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["reverse-proxy"]["environment"]["SITE_ADDRESS"])')
[[ "$site" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]+[a-zA-Z0-9]$ && "$site" == *.* && "$site" != *replace* && "$site" != *.invalid ]] || { echo 'A real bare hostname with approved DNS is required.' >&2; exit 1; }
phase=images
"${compose[@]}" pull backend reverse-proxy
images=$("${compose[@]}" config --format json | python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]; print(s["backend"]["image"]); print(s["reverse-proxy"]["image"])')
while IFS= read -r image; do
  labels=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.source"}}' "$image")
  [[ "${labels,,}" == "$tag https://github.com/dev-ssw/partysync" ]] ||
    { echo 'Image revision or source label mismatch.' >&2; exit 1; }
done <<< "$images"
# Never recreate a running DB as part of an application release. DB upgrades are separate.
phase=database
"${compose[@]}" up -d --no-recreate --wait --wait-timeout 120 postgres
tables=$(app_query "select count(*) from pg_tables where schemaname='public'")
if [[ "$tables" != 0 ]]; then
  phase=backup
  bash "$repo_root/deploy/backup.sh"
fi
phase=internal-health
# Allow backend startup grace, failed probes and the proxy's subsequent health check.
if ! "${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 420 backend reverse-proxy; then
  echo 'Deployment health check failed. No DB rollback or automatic image downgrade was performed.' >&2
  "${compose[@]}" ps
  # Emit targeted diagnostics rather than container configuration, which contains secrets.
  backend_id=$("${compose[@]}" ps -q backend)
  if [[ -n "$backend_id" ]]; then
    docker inspect --format '{{json .State.Health}}' "$backend_id" || true
  fi
  "${compose[@]}" logs --no-color --tail 100 backend || true
  exit 1
fi
phase=external-health
curl --fail --silent --show-error --max-time 30 --retry 2 --retry-max-time 60 "https://$site/healthz" > /dev/null
phase=observed-health
backend_state=$(observe backend)
proxy_state=$(observe reverse-proxy)
[[ "$backend_state" == "$tag running healthy" && "$proxy_state" == "$tag running healthy" ]] ||
  { echo 'Running revisions or health do not match the deployment target.' >&2; exit 1; }
phase=publish-state
if [[ "$current" != "$tag" && -n "$current" ]]; then
  temporary=$(mktemp "$state_dir/.previous.XXXXXX")
  printf '%s\n' "$current" > "$temporary"
  mv -- "$temporary" "$state_dir/previous"
  previous=$current
fi
temporary=$(mktemp "$state_dir/.current.XXXXXX")
printf '%s\n' "$tag" > "$temporary"
mv -- "$temporary" "$state_dir/current"
current=$tag
write_state success
printf 'Healthy release: %s\n' "$tag"
