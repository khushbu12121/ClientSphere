# Release pipeline and rollback (simulated)

## Pipeline
```
PR ──► CI (ci.yml): lint · types · DB · API · Python · web · e2e · security · Docker build
          │ merge to main
          ▼
tag vX.Y.Z ──► release.yml
                 1. build images  api / web / intelligence   (pushed to ghcr.io only if repo variable PUBLISH_IMAGES=true)
                 2. staging-simulation  (GitHub environment — can require manual approval)
                      docker compose up on the runner → scripts/smoke-test.sh → backup + restore drill → tear down
```
Nothing is deployed to a server. "Staging" exists only for the minutes the GitHub runner is alive.

## Rollback
Images are tagged with both the version (`v1.2.0`) and the commit (`sha-<commit>`), so going back is
"run the previous tag".

1. **App-only bug (no migration in the release):** redeploy the previous image tag
   (locally: `git switch --detach v1.1.0 && docker compose up -d --build api worker web`). Smoke test.
2. **Release included a migration:** migrations are written backward compatible (expand → contract,
   see `docs/git/migration-review.md`), so the previous app version still runs on the new schema →
   roll back the app as in 1. Write a *new* forward migration to undo the schema change if needed.
3. **Data was damaged:** stop api/worker, restore the pre-release backup
   (`restore-db.ps1 -ReplaceLive`; always run `backup-db` before applying a release with migrations), roll back the app, smoke test.
4. Write an incident note in `docs/incidents/` (same format as the existing ones) — what happened, impact, fix, prevention.

## Rollback drill (local)
```powershell
git switch --detach <previous tag or commit>
docker compose up -d --build
sh scripts/smoke-test.sh     # (Git Bash) — or open http://localhost:3100 and log in
git switch main && docker compose up -d --build
```
