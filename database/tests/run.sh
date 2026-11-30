#!/bin/sh
# Runs inside the db-init container (it already has the DB env vars).
set -eu
export PGPASSWORD="$POSTGRES_PASSWORD"
psql -h "${PGHOST:-postgres}" -p "${PGPORT:-5432}" -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v ON_ERROR_STOP=1 -f "${TEST_FILE:-/dbtests/integrity.test.sql}"
