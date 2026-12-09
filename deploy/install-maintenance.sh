#!/usr/bin/env bash
# Explicit, one-time operator action AFTER a verified production release.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root with sudo." >&2; exit 1; }
root=/opt/partysync
current="$root/shared/state/current"
[[ -s "$current" ]] || { echo "No verified production release." >&2; exit 1; }
read -r sha < "$current"
[[ "$sha" =~ ^[a-f0-9]{40}$ ]] || { echo "Invalid production SHA." >&2; exit 1; }
source_dir="$root/releases/$sha/deploy"
[[ "$(realpath -- "$(dirname -- "${BASH_SOURCE[0]}")")" == "$source_dir" ]] || {
  echo "Installer must be run from the currently deployed release." >&2
  exit 1
}
id ubuntu >/dev/null
getent group docker >/dev/null
[[ -f "$root/shared/.env.prod" && -d "$root/shared/backups" ]] || {
  echo "Production environment and backup directory are required." >&2
  exit 1
}
install -d -m 0755 "$root/shared/bin"
install -o root -g root -m 0755 "$source_dir/periodic-maintenance.sh" \
  "$root/shared/bin/periodic-maintenance.sh"
for file in partysync-db-backup.service partysync-db-backup.timer \
            partysync-db-restore-check.service partysync-db-restore-check.timer; do
  install -o root -g root -m 0644 "$source_dir/systemd/$file" \
    "/etc/systemd/system/$file"
done
systemctl daemon-reload
# Enable the lightweight daily backup only. 1 GiB instances require a first
# manual restore test before the weekly verification timer is enabled.
systemctl enable --now partysync-db-backup.timer
echo "Daily backup timer enabled."
echo "Weekly restore timer INSTALLED but DISABLED until first manual validation."
systemctl list-timers --all --no-pager partysync-db-backup.timer
echo "At a low-traffic time: sudo systemctl start partysync-db-restore-check.service"
echo "After a successful result: sudo systemctl enable --now partysync-db-restore-check.timer"
