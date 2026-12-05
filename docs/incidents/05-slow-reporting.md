# Incident 05 — Slow import/report processing (real, found during development)

| | |
|---|---|
| Status | Fixed, regression-tested |
| Found | Session 1, by `tests/test_benchmark.py` |
| Service | `apps/intelligence` — duplicate detection (`app/core/dedupe.py`) |
| Severity | High (a 10k-row import would time out the API's 5 s call to the service) |

## Reproduce

1. Check out the commit before the fix (blocking key `last_name[0] + company_key[:3]`).
2. `cd apps/intelligence && pytest tests/test_benchmark.py -s`
3. Observed: the 10 000-row import did not finish within 120 s (killed).

## Root cause

Fuzzy duplicate matching compares a row only with records in the same *bucket*. The bucket
key used only the **first 3 characters** of the normalized company name. Real data has
many companies sharing a prefix ("Company 1…500", "Global …", "Tech …"), so thousands of
records shared one bucket and every row ran `SequenceMatcher.ratio()` against all of them —
O(n²) work (≈ 10 000 × 2 500 expensive comparisons).

## Fix

- Bucket key = first 3 letters of last name + **full** normalized company key.
- At most `MAX_BUCKET_COMPARISONS = 50` comparisons per row (hard upper bound).
- `real_quick_ratio()` / `quick_ratio()` cheap upper bounds skip `ratio()` when a match is impossible.

Result: **> 120 s → 1.31 s** for 10 000 rows vs 20 000 existing records (same machine).

## Regression tests

- `tests/test_dedupe.py::test_regression_similar_company_prefixes_do_not_share_a_bucket`
- `tests/test_benchmark.py::test_import_10k_rows_against_20k_existing_is_fast_and_correct` (fails if > 60 s; also asserts exactly 199 duplicates, so speed was not bought by losing correctness)

## Trade-off accepted

Two records whose *company names* differ by a typo are no longer fuzzy-compared. Email and
phone matches (exact) are unaffected. Documented in Assessment 05 docs.

## Prevention

- Benchmark test runs in CI on every PR.
- Any change to `dedupe.py` requires a benchmark result in the PR description (PR template).

## Analytics reporting performance — 50K-opportunity validation

The analytics computation was independently benchmarked using 50,000
synthetic opportunities through `apps/intelligence/app/core/analytics.py`
and the `compute_all()` function.

### Repeated benchmark evidence

| Run | Workload | Measured computation time |
|---|---|---:|
| Initial | 50,000 opportunities | 0.60 s |
| Repeat 1 | 50,000 opportunities | 0.51 s |
| Repeat 2 | 50,000 opportunities | 0.83 s |

All three runs passed the benchmark threshold of 20 seconds.

The measured range was 0.51–0.83 seconds, with an average of
approximately 0.65 seconds.

### Implementation characteristics

The analytics implementation uses a bounded number of passes over
opportunities and stage history for win/loss metrics, sales velocity,
stage conversion and forecasting. The documented computational
approach is O(n + h), where n is the number of opportunities and h is
the total amount of stage history processed.

### Regression test

`apps/intelligence/tests/test_benchmark.py`

- `test_analytics_50k_opportunities_is_fast`

The test verifies that the analytics calculation returns a non-empty
result and completes below the 20-second threshold.

### Evidence limitation

This benchmark measures the Intelligence service's analytics
calculation over synthetic in-memory input. It does not measure the
complete API-to-database reporting path, database query latency,
network latency or frontend chart rendering.

A separate pre-fix slow-reporting measurement and historical faulty
implementation were not established in this evidence. Therefore, the
results demonstrate current analytics performance and regression
protection, not a measured before-and-after reporting incident fix.

### Latest CSV import measurements

The same benchmark file was also executed three times for the
10,000-row import against 20,000 existing records:

| Run | Measured time |
|---|---:|
| Initial | 8.02 s |
| Repeat 1 | 9.02 s |
| Repeat 2 | 8.70 s |

All runs passed the 60-second threshold and the correctness assertion
of exactly 199 duplicate rows.

The earlier 1.31-second measurement remains an earlier recorded
result; the repeated measurements above are the latest reproducible
evidence from this session.
