#!/bin/bash
# Restore one encrypted dump into a throwaway database and print a few counts.
# Usage: restore-check.sh /path/musabe-XXXX.dump.age
# Needs the age identity (private key) in AGE_IDENTITY, and a superuser DATABASE_URL_ADMIN.
set -euo pipefail
FILE="${1:?path to the .dump.age file}"
: "${AGE_IDENTITY:?path to the age private key}"
: "${DATABASE_URL_ADMIN:?postgres superuser URL, used only for this check}"
NAME="${RESTORE_DB:-musabe_restore}"
age -d -i "$AGE_IDENTITY" "$FILE" > /tmp/musabe-restore.dump
psql "$DATABASE_URL_ADMIN" -c "DROP DATABASE IF EXISTS ${NAME};" -c "CREATE DATABASE ${NAME};"
pg_restore --no-owner --dbname="${DATABASE_URL_ADMIN%/*}/$NAME" /tmp/musabe-restore.dump
rm -f /tmp/musabe-restore.dump
psql "${DATABASE_URL_ADMIN%/*}/$NAME" -c "SELECT 'students' AS what, count(*) FROM students UNION ALL SELECT 'receipts', count(*) FROM receipts UNION ALL SELECT 'fee_payments', count(*) FROM fee_payments;"
echo "Compare these numbers with the live school, then drop $NAME."
