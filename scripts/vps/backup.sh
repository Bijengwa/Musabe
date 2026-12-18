#!/bin/bash
# Daily encrypted dump of musabe_db. The age private key must NOT live on this server.
#   AGE_RECIPIENT=age1...  BACKUP_DIR=/var/backups/musabe  DATABASE_URL=postgres://musabe_owner:...@127.0.0.1/musabe_db
set -euo pipefail
: "${AGE_RECIPIENT:?Set AGE_RECIPIENT to the age public key}"
: "${DATABASE_URL:?Set DATABASE_URL for musabe_owner}"
DIR="${BACKUP_DIR:-/var/backups/musabe}"
mkdir -p "$DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
FILE="$DIR/musabe-$STAMP.dump.age"
pg_dump -Fc --dbname="$DATABASE_URL" | age -r "$AGE_RECIPIENT" -o "$FILE"
find "$DIR" -name 'musabe-*.dump.age' -mtime +30 -delete
echo "Wrote $FILE"
# Copy off the machine yourself, for example:
# scp "$FILE" backup@other-host:/musabe/
