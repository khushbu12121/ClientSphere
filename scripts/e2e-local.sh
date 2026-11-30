#!/bin/sh
# Starts the full stack WITHOUT Docker (for the build sandbox / CI), runs Playwright, stops it.
# Needs: PostgreSQL on 55432, Redis on 56379, Python with apps/intelligence requirements.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
export DATABASE_URL=${DATABASE_URL:-postgresql://clientsphere:change-me-local-only@localhost:55432/clientsphere_e2e}
export REDIS_URL=${REDIS_URL:-redis://localhost:56379}
export JWT_ACCESS_SECRET=e2e-secret-e2e-secret-e2e-secret-0123456789
export INTELLIGENCE_INTERNAL_TOKEN=e2e-intelligence-token-123456
export INTELLIGENCE_URL=http://127.0.0.1:18200
export API_PORT=14100 WORKER_HEALTH_PORT=14200 LOG_LEVEL=warn
export API_INTERNAL_URL=http://127.0.0.1:14100 E2E_BASE_URL=http://127.0.0.1:13100
PIDS=""
# Kill each started process AND its children (npx starts next-server as a child).
cleanup() { for p in $PIDS; do pkill -TERM -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM
(cd "$ROOT/apps/intelligence" && exec python3 -m uvicorn app.main:app --host 127.0.0.1 --port 18200 --log-level warning) & PIDS="$PIDS $!"
npm run -s db:migrate -w @clientsphere/api -- --seed >/dev/null
(cd "$ROOT/apps/api" && exec node dist/server.js) & PIDS="$PIDS $!"
(cd "$ROOT/apps/api" && exec node dist/worker.js) & PIDS="$PIDS $!"
(cd "$ROOT/apps/web" && exec npx next start -p 13100 -H 127.0.0.1) & PIDS="$PIDS $!"
for i in $(seq 1 60); do curl -sf http://127.0.0.1:13100/login >/dev/null && curl -sf http://127.0.0.1:14100/ready >/dev/null && break; sleep 1; done
cd "$ROOT/apps/web" && npx playwright test "$@"
