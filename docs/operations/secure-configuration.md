# Secure configuration

## Secrets
| Variable | Used by | Rule |
|---|---|---|
| `POSTGRES_PASSWORD` | postgres, api, worker | Long random; never the dev value in production |
| `JWT_ACCESS_SECRET` | api | ≥32 random bytes. Changing it logs everyone out (access tokens) |
| `INTELLIGENCE_INTERNAL_TOKEN` | api → intelligence | ≥32 random bytes; service-to-service auth |
| `WEBHOOK_SIGNING_SECRET` | api | Master key; per-organization webhook secrets are derived from it (HMAC) |

Generate: `openssl rand -hex 32` · PowerShell: `-join ((1..32) | % { '{0:x2}' -f (Get-Random -Max 256) })`

* `.env`, `.env.production` are git-ignored; only `*.example` files with placeholders are committed.
* CI runs **gitleaks** on the history to catch accidentally committed secrets.
* `apps/api/src/config.ts` validates every variable with Zod at startup and, when `NODE_ENV=production`,
  **refuses to start** with placeholder/short secrets or `COOKIE_SECURE=false` (tested in `tests/config.test.ts`).
* Rotation: change the value in the secret store → restart the service. JWT rotation forces re-login (refresh
  tokens stay valid because they are random DB-stored tokens, not JWTs).

## Authentication & sessions
* Passwords: scrypt with per-user salt; lockout after 5 failures; rate limits on login (per IP+email).
* Access token: 15 minutes, kept **in memory** in the browser (not localStorage).
* Refresh token: httpOnly, `SameSite=Strict`, `Path=/api/v1/auth`, `Secure` behind HTTPS; rotated on every use;
  reuse of an old token revokes the whole session family.
* CSRF: cookie-authenticated endpoints require `x-requested-with: ClientSphere`.

## Network & headers
* Only the reverse proxy is published, and only on `127.0.0.1` in this simulation.
* Caddy adds HSTS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, removes `Server`.
* Next.js and the API (helmet) set their own security headers too (defence in depth).
* Request body limits: 1 MB for JSON, 6 MB for CSV imports (5 MB CSV text).
* `/api/docs` and `/metrics` are not reachable through the proxy.

## Least privilege
* Containers run as non-root users (see the Dockerfiles).
* The web container is on the `app` network only — it cannot open a connection to Postgres.
* Recommended for real production: a separate DB role for migrations (DDL) and one for the app (DML only).
