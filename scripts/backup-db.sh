#!/bin/sh
# Back up the ClientSphere database from the running compose stack (Assessment 14).
# Usage: sh scripts/backup-db.sh [backup-dir]        (default ./backups)
# Output: <dir>/clientsphere-YYYYmmdd-HHMMSS.dump  (pg_dump custom format) + .sha256 checksum
# Extra compose files: COMPOSE_ARGS="-f docker-compose.yml -f docker-compose.prod.yml" sh scripts/backup-db.sh
set -eu
DIR=${1:-./backups}
COMPOSE=${COMPOSE_ARGS:-}
mkdir -p "$DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
FILE="$DIR/clientsphere-$STAMP.dump"
echo "Backing up to $FILE ..."
# pg_dump runs INSIDE the postgres container, so the database port never has to be exposed.
# shellcheck disable=SC2086
docker compose $COMPOSE exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges' > "$FILE"
[ -s "$FILE" ] || { echo "Backup is empty — failed"; rm -f "$FILE"; exit 1; }
( cd "$DIR" && sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256" )
echo "OK: $(du -h "$FILE" | cut -f1)  checksum: $FILE.sha256"
# Retention: keep the newest 14 backups.
ls -1t "$DIR"/clientsphere-*.dump 2>/dev/null | tail -n +15 | while read -r old; do rm -f "$old" "$old.sha256"; done
