# Backup and disaster recovery

## Targets (for this simulation)
| | Target | How |
|---|---|---|
| **RPO** (max data loss) | 24 h | daily `pg_dump` (a real system would add WAL archiving / PITR for minutes) |
| **RTO** (max downtime) | 30 min | restore script + smoke test, practised in the drill below |
| Retention | 14 most recent dumps | `backup-db.sh` deletes older ones |

Redis holds only BullMQ wake-up signals; the **database is the source of truth** for automation
(scheduled retries live in `workflow_executions.run_at`), so losing Redis loses no business data.

## Back up
```powershell
.\scripts\backup-db.ps1                 # Windows  → .\backups\clientsphere-YYYYmmdd-HHMMSS.dump + .sha256
```
```bash
sh scripts/backup-db.sh ./backups       # macOS / Linux / Git Bash
```
Schedule daily with Windows Task Scheduler (`powershell -File C:\path\scripts\backup-db.ps1`) or cron.
Copy backups **off the machine** (an encrypted external drive / another location) — a backup on the
same disk does not survive a disk failure.

## Restore drill (safe — does not touch live data)
```powershell
.\scripts\restore-db.ps1 -File .\backups\clientsphere-XXXX.dump
```
It checks the SHA-256 checksum, restores into a scratch database `clientsphere_restore_check`,
compares row counts of the main tables with the live database, then drops the scratch database.
Expected last line: `RESTORE VERIFIED …`. Run this monthly; a backup that was never restored is a hope, not a backup.

Verified in the build sandbox (session 6) against the seeded e2e database, with a test stand-in for
the `docker` command (no Docker daemon there): backup 248 KB, restored counts matched live for all
9 tables, and a deliberately corrupted file was refused (`Checksum mismatch`).
Evidence: `docs/testing/evidence/session6-backup-restore.txt`. **Not yet run against real Docker containers.**

## Runbooks
**1. Database container won't start / data volume corrupted**
1. `docker compose logs postgres` — note the error.
2. `docker compose down` (keep volumes!) and try `docker compose up -d postgres` once more.
3. If still broken: `docker volume rm clientsphere_pgdata` → `docker compose up -d` (db-init recreates the schema)
   → `.\scripts\restore-db.ps1 -File <latest> -ReplaceLive` → smoke test.

**2. Bad data change (someone deleted/overwrote records)**
1. Find when it happened: Admin → Audit log (actor, time, before/after values).
2. Small change → fix by hand from the audit log's "before" values.
3. Large change → restore the backup from before that time into the scratch DB (verify-only mode keeps
   nothing — instead restore manually with `pg_restore -d clientsphere_restore_check`), copy the needed rows back.

**3. Bad release** → see [release-and-rollback.md](release-and-rollback.md).

**4. Leaked secret** → generate a new value, update `.env`/secret store, `docker compose up -d` (recreates the
containers). JWT secret change logs everyone out; webhook secret change requires re-sharing with senders.
Check the audit log and integration logs for misuse during the exposure window.

**5. Whole machine lost** → new machine: install Docker Desktop, clone the repo, restore `.env` from your
password manager, `docker compose up -d`, restore the latest off-machine backup with `-ReplaceLive`.
