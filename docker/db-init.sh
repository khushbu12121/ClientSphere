#!/bin/sh
# One-shot job: apply SQL migrations in order, then seed. Idempotent: skips applied migrations.
set -eu
export PGPASSWORD="$POSTGRES_PASSWORD"
PSQL="psql -h ${PGHOST:-postgres} -p ${PGPORT:-5432} -U $POSTGRES_USER -d $POSTGRES_DB -v ON_ERROR_STOP=1 -q"
$PSQL -c 'CREATE TABLE IF NOT EXISTS _cs_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())'
for dir in "${MIGRATIONS_DIR:-/migrations}"/*/; do
  name=$(basename "$dir")
  if [ "$($PSQL -tAc "SELECT 1 FROM _cs_migrations WHERE name='$name'")" = "1" ]; then
    echo "skip   $name"
  else
    echo "apply  $name"
    $PSQL -1 -f "$dir/migration.sql" -c "INSERT INTO _cs_migrations(name) VALUES ('$name')"
  fi
done
if [ "${SEED:-true}" = "true" ]; then echo "seed   database/seed/seed.sql"; $PSQL -f "${SEED_FILE:-/seed/seed.sql}"; fi
echo "database ready"
