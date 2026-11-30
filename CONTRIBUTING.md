# Contributing to ClientSphere

ClientSphere is a learner project. This guide describes the workflow a team would follow on it
(Assessment 10). **Honesty note:** the project currently has one author; the review process below
is documented and enforced by templates/CI, but no real peer reviews have happened yet.

## 1. Set up
See the README (Docker Desktop: `docker compose up -d --build`, then http://localhost:3100).

## 2. Branches
| Branch | Purpose |
|---|---|
| `main` | Always releasable. Protected. Only merged through PRs. |
| `develop` | Integration branch for the next release (optional for small teams). |
| `feature/<issue>-<short-name>` | New work, e.g. `feature/42-lead-import-preview` |
| `fix/<issue>-<short-name>` | Bug fixes |
| `hotfix/<short-name>` | Urgent fix branched from `main`, merged back to `main` and `develop` |
| `release/vX.Y.Z` | Release hardening (only fixes) |

Details: [docs/git/branching-strategy.md](docs/git/branching-strategy.md)

## 3. Commits — Conventional Commits
```
feat(leads): add CSV import preview
fix(auth): rotate refresh token under row lock
docs(api): document pipeline board endpoint
test(access): reps cannot read other teams' deals
chore(ci): cache pip downloads
```
Small commits, one idea each. Never commit `.env*` files (only the `.example` ones).

## 4. Before opening a PR
```bash
npm run api:lint && npm run web:lint
npm run api:typecheck && npm run web:typecheck
npm run api:test && npm run web:test && npm run py:test
npm run docs:validate && npm run docs:postman   # if you touched the API
```

## 5. Pull requests
* Fill in the PR template honestly (including "not tested" if so).
* Keep PRs under ~400 changed lines where possible.
* At least **one approving review** (two for `database/` or `auth/`/`access/` changes — see CODEOWNERS).
* All CI checks green. Resolve every review conversation.
* **Squash merge** with a Conventional Commit title.

Review checklist: [docs/git/code-review-checklist.md](docs/git/code-review-checklist.md) ·
Migrations: [docs/git/migration-review.md](docs/git/migration-review.md) ·
Branch protection: [docs/git/branch-protection.md](docs/git/branch-protection.md)

## 6. Merge conflicts
`git fetch origin && git rebase origin/main`, fix conflicts file by file, re-run the tests,
`git push --force-with-lease`. Never resolve a conflict in a migration file by editing an
already-merged migration — add a new one instead.
