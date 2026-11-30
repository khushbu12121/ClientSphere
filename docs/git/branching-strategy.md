# Branching strategy (Assessment 10)

> Documented process for a team. ClientSphere currently has one author; nothing here claims that
> real reviews or releases happened.

ClientSphere uses a light **GitHub Flow + release branches** model.

```
main ──●────────●──────────●───────────●── (tags v1.0.0, v1.1.0 …)
        \      / \        /             \
feature  ●──●─●   \  fix ●               hotfix ●  (merged to main, then develop)
                   \
release/v1.1.0      ●──● (only fixes) ──► tag v1.1.0
```

| Rule | Why |
|---|---|
| `main` is protected and always releasable | Anyone can cut a release from it at any time |
| Work happens on short-lived branches (< 3 days) | Small PRs are reviewed better, fewer conflicts |
| Branch names: `feature/<issue>-<slug>`, `fix/…`, `hotfix/…`, `release/vX.Y.Z` | Traceable to issues |
| Rebase on `main` before review; squash-merge | Linear history; one commit per change |
| Release = tag `vX.Y.Z` on `main` (SemVer) | Triggers `.github/workflows/release.yml` (simulated staging) |
| Hotfix: branch from the release tag, PR to `main`, then cherry-pick to `develop` | Fixes reach every line |

## Versioning
* **MAJOR** — breaking API change (e.g. removed field) → also bump `/api/v2`.
* **MINOR** — new feature, backward compatible.
* **PATCH** — bug fix only.

## Worked example — a feature from issue to release
1. Issue #42 "Import preview should show duplicate reasons".
2. `git switch -c feature/42-duplicate-reasons origin/main`
3. Commits: `feat(imports): return duplicate reasons from intelligence`, `test(imports): …`
4. Open a PR → template filled → CI runs → CODEOWNERS (`/apps/intelligence/`) requested.
5. Reviewer leaves comments using the checklist; author pushes fixes; reviewer approves.
6. Squash-merge → `main` CI green → later `git tag v1.3.0 && git push --tags` → release workflow.
