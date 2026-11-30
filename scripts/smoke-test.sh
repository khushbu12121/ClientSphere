#!/bin/sh
# Smoke test a running ClientSphere stack (used by the release workflow and after a restore).
# Usage: sh scripts/smoke-test.sh [web-url] [api-url]   (defaults: localhost:3100 / localhost:4100)
#   For the HTTPS simulation: SMOKE_INSECURE=1 sh scripts/smoke-test.sh https://localhost:8443 https://localhost:8443
#   (when both URLs are equal the direct API probes are skipped)
set -eu
WEB=${1:-http://localhost:3100}
API=${2:-http://localhost:4100}
K=""; [ "${SMOKE_INSECURE:-}" = "1" ] && K="-k"   # Caddy's local CA is not trusted by curl
fail() { echo "SMOKE FAIL: $1"; exit 1; }
echo "Waiting for the web app ..."
i=0; until curl $K -sf "$WEB/login" >/dev/null 2>&1; do
  i=$((i+1)); [ $i -gt 90 ] && fail "web not reachable after 180 s"; sleep 2; done
if [ "$API" != "$WEB" ]; then   # direct API probes (not reachable through the HTTPS proxy, by design)
  i=0; until curl $K -sf "$API/ready" >/dev/null 2>&1; do
    i=$((i+1)); [ $i -gt 60 ] && fail "API /ready not OK after 120 s"; sleep 2; done
  curl $K -sf "$API/health" >/dev/null || fail "/health"
  echo "ok  api /health and /ready"
fi
code=$(curl $K -s -o /dev/null -w '%{http_code}' "$WEB/login"); [ "$code" = 200 ] || fail "web /login returned $code"
echo "ok  web /login"
LOGIN=$(curl $K -sf -H 'content-type: application/json' -d '{"email":"manager@clientsphere.local","password":"Demo@12345"}' "$WEB/api/v1/auth/login") || fail "login through the web proxy"
TOKEN=$(printf '%s' "$LOGIN" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
[ -n "$TOKEN" ] || fail "no access token in login response"
echo "ok  login (manager, through the same-origin proxy)"
for path in leads opportunities dashboard; do
  code=$(curl $K -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer $TOKEN" "$WEB/api/v1/$path")
  [ "$code" = 200 ] || fail "GET /api/v1/$path returned $code"
  echo "ok  GET /api/v1/$path"
done
code=$(curl $K -s -o /dev/null -w '%{http_code}' "$WEB/api/v1/leads"); [ "$code" = 401 ] || fail "unauthenticated request returned $code (expected 401)"
echo "ok  unauthenticated request is rejected"
echo "SMOKE TEST PASSED"
