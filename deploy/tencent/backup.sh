#!/usr/bin/env bash
set -euo pipefail
destination=/var/backups/tarkov-radar
umask 077
install -d -m 0700 "$destination"
exec 9>"$destination/.backup.lock"
flock -n 9 || exit 1
stamp=$(date -u +%Y%m%dT%H%M%SZ)
staging=$(mktemp -d "$destination/.backup-$stamp-XXXXXX")
trap 'rm -rf -- "$staging"' EXIT
node=/opt/tarkov-radar/node/bin/node
scripts=/opt/tarkov-radar/current/scripts
# Snapshot complete atomically replaced day files, then rebuild quote indexes from those copies.
"$node" "$scripts/backup-market.mjs" /var/lib/tarkov-radar "$staging/market"
tar -czf "$staging/market-$stamp.tar.gz" -C "$staging/market" .
# Private admin settings contain the SMTP authorization secret.
if [[ -d /var/lib/tarkov-radar/admin ]]; then
    mapfile -d '' admin_files < <(find /var/lib/tarkov-radar/admin -maxdepth 1 -type f -name '*.json' -printf '%P\0')
    if (( ${#admin_files[@]} > 0 )); then
        tar -czf "$staging/admin-$stamp.tar.gz" -C /var/lib/tarkov-radar/admin -- "${admin_files[@]}"
    fi
fi
for database in comments accounts; do
    if [[ -f /var/lib/tarkov-radar/community/$database.sqlite ]]; then
        "$node" "$scripts/backup-comments.mjs" "/var/lib/tarkov-radar/community/$database.sqlite" "$staging/$database-$stamp.sqlite"
    fi
done
# Publish only after every snapshot and archive has succeeded. Failed runs retain old backups.
for artifact in "$staging"/*.tar.gz "$staging"/*.sqlite; do
    [[ -f "$artifact" ]] || continue
    mv -- "$artifact" "$destination/"
done
find "$destination" -maxdepth 1 -type f \( -name 'accounts-*.sqlite' -o -name 'comments-*.sqlite' -o -name 'ledger-*.tar.gz' -o -name 'market-*.tar.gz' -o -name 'admin-*.tar.gz' \) -mtime +14 -delete
