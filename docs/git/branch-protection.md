# Branch protection settings (Assessment 10)

These are the settings to apply in **GitHub → Settings → Branches → Add rule** (or Rulesets) for
`main`. They are documented here because they cannot be stored in the repository itself.
Applying them is a manual step for the repository owner.

| Setting | Value |
|---|---|
| Require a pull request before merging | ✅ |
| Required approvals | 1 (2 recommended for `database/`, `auth/`, `access/`) |
| Dismiss stale approvals when new commits are pushed | ✅ |
| Require review from Code Owners | ✅ (uses `.github/CODEOWNERS`) |
| Require conversation resolution | ✅ |
| Require status checks to pass | ✅ — `Lint, typecheck, API spec`, `Database migrations + integrity tests`, `API tests (Vitest + Supertest)`, `Intelligence service (pytest)`, `Web unit tests + production build`, `End-to-end (Playwright, full stack)`, `Security scans`, `Docker images build + compose config` |
| Require branches to be up to date | ✅ |
| Require linear history | ✅ (squash merge only) |
| Allow force pushes / deletions | ❌ |
| Do not allow bypassing (include administrators) | ✅ |

Also recommended: **Settings → Code security** → enable Dependabot alerts, secret scanning and
push protection; **Environments → `staging-simulation`** → add yourself as a required reviewer
so the release workflow pauses for manual approval.

> A one-author repository cannot approve its own PRs. For a solo learner, keep "require PR" and
> status checks on, and set required approvals to 0 — and say so honestly in any report.
