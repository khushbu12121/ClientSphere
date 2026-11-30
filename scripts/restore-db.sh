#!/bin/sh
# Restore a ClientSphere backup (Assessment 14).
#
#   sh scripts/restore-db.sh <file.dump> --verify-only
#       Restores into a SEPARATE scratch database (clientsphere_restore_check), compares row
#       counts with the live database, then drops the scratch DB. Live data is never touched.
#
#   sh scripts/restore-db.sh <file.dump> --replace-live
#       Disaster recovery: stops api/worker, replaces the live database, restarts them.
#       Asks you to type the database name to confirm.
set -eu
FILE=${1:?usage: restore-db.sh <file.dump> --verify-only|--replace-live}
MODE=${2:---verify-only}
COMPOSE=${COMPOSE_ARGS:-}
[ -f "$FILE" ] || { echo "No such file: $FILE"; exit 1; }
if [ -f "$FILE.sha256" ]; then
  ( cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" ) || { echo "Checksum mismatch — backup is corrupted"; exit 1; }
fi
# shellcheck disable=SC2086
pg() { docker compose $COMPOSE exec -T postgres "$@"; }
TABLES="organizations users leads contacts companies opportunities activities tasks audit_logs"
count_rows() { # $1 = database
  for t in $TABLES; do
    printf '%s=' "$t"; pg sh -c "psql -U \"\$POSTGRES_USER\" -d $1 -tAc 'SELECT count(*) FROM $t'"
  done
}

case "$MODE" in
  --verify-only)
    SCRATCH=clientsphere_restore_check
    pg sh -c "psql -U \"\$POSTGRES_USER\" -d postgres -qc 'DROP DATABASE IF EXISTS $SCRATCH' -c 'CREATE DATABASE $SCRATCH'"
    pg sh -c "pg_restore -U \"\$POSTGRES_USER\" -d $SCRATCH --no-owner --exit-on-error" < "$FILE"
    LIVE_DB=$(pg sh -c 'echo "$POSTGRES_DB"' | tr -d '\r')
    count_rows "$SCRATCH" > /tmp/cs_restored.txt
    count_rows "$LIVE_DB" > /tmp/cs_live.txt
    pg sh -c "psql -U \"\$POSTGRES_USER\" -d postgres -qc 'DROP DATABASE $SCRATCH'"
    echo "table counts (restored vs live):"; paste /tmp/cs_restored.txt /tmp/cs_live.txt
    if diff -q /tmp/cs_restored.txt /tmp/cs_live.txt >/dev/null; then
      echo "RESTORE VERIFIED: the backup restores cleanly and matches the live row counts."
    else
      echo "Restore works, but counts differ from live (normal if data changed after the backup)."
    fi
    ;;
  --replace-live)
    LIVE_DB=$(pg sh -c 'echo "$POSTGRES_DB"' | tr -d '\r')
    printf 'This REPLACES database "%s". Type its name to continue: ' "$LIVE_DB"; read -r answer
    [ "$answer" = "$LIVE_DB" ] || { echo "Cancelled."; exit 1; }
    # shellcheck disable=SC2086
    docker compose $COMPOSE stop api worker
    pg sh -c "pg_restore -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --clean --if-exists --no-owner --exit-on-error" < "$FILE"
    # shellcheck disable=SC2086
    docker compose $COMPOSE start api worker
    echo "Live database restored. Run: sh scripts/smoke-test.sh"
    ;;
  *) echo "Unknown mode $MODE"; exit 1 ;;
esac
