# Assessment 15 — CRM Incident Simulation
## Root Cause Analysis, Fixes, Regression Tests and Evidence

**Project:** ClientSphere — Enterprise CRM, Sales Pipeline & Workflow Automation
**Assessment:** 15 — CRM Incident Simulation
**Repository:** https://github.com/khushbu12121/ClientSphere

---

## 1. Assessment objective

Investigate and document five CRM incident scenarios:

1. Duplicate imports
2. Incorrect lead assignment
3. Failed workflow automation
4. Inaccurate sales forecast
5. Slow reporting

For each incident, the implementation focuses on root-cause analysis, backend-level fixes, regression tests, failure handling and prevention.

This report consolidates the five detailed incident reports in this directory. The individual reports remain the detailed source of implementation and reproduction information.

## 2. Incident status overview

| Incident | Classification | Implementation and evidence | Status |
|---|---|---|---|
| 01 — Duplicate imports | Simulated incident | Content-hash idempotency, database uniqueness protection, safe commit behavior and regression tests | Implemented |
| 02 — Incorrect lead assignment | Simulated fault reproduced through mutation | Centralized owner-role validation, team visibility checks and automation validation | Implemented |
| 03 — Failed automation | Simulated dependency outage | Transaction-safe side effects, controlled retries, DEAD state, worker recovery and manual retry | Implemented |
| 04 — Inaccurate forecast | Simulated faulty implementation reproduced through mutation | Exclusion of overdue and undated deals, explicit as-of date, currency validation and historical fallback | Implemented |
| 05 — Slow reporting | Actual import-performance issue; analytics benchmark added | Bounded fuzzy matching, performance regression tests and separate analytics computation benchmark | Partially verified for the reporting requirement |

**Important classification note:** Incidents 01–04 are controlled simulations or faulty variants, not claims of actual production outages. Incident 05 documents an actual development-time import performance problem. The analytics benchmark is additional performance evidence, not proof that a slow production reporting endpoint was fixed.

## 3. Detailed root-cause analysis

### 3.1 Duplicate imports

**Area:** `apps/api/src/modules/imports.ts`

**Scenario:** A user uploads a CSV file, experiences a timeout and submits the same file again. A request-based importer can create duplicate leads or repeated side effects.

**Root cause:** Import identity was not reliably tied to the contents of the uploaded file, and concurrent requests needed database-level protection.

**Fix and safeguards:**
- Calculate a SHA-256 hash of file contents.
- Reuse an existing import job for the same organization and file hash.
- Enforce uniqueness at database level to protect against concurrent submissions.
- Lock the import job during commit.
- Make completed commits idempotent.
- Skip late duplicate records using conflict-safe insertion.

**Regression evidence:**
- `apps/api/tests/imports.test.ts`
- Database integrity tests for uniqueness constraints.

**Prevention:** Application-level idempotency is backed by database constraints and safe commit behavior.

**Classification:** Simulated incident with regression protection.

### 3.2 Incorrect lead assignment

**Area:** `apps/api/src/modules/leads.ts`

**Scenario:** A lead is assigned to a user who does not have permission to work with leads, making the record inaccessible to the intended Sales workflow.

**Root cause:** A basic organization-membership check is not sufficient to establish that a user is an eligible lead owner.

**Fix and safeguards:**
- Validate that the selected owner belongs to the same organization.
- Reject inactive or unauthorized owners.
- Restrict eligible owners to supported Sales roles.
- Derive team information from the validated owner.
- Apply the same owner validation to automation-driven assignments.
- Treat invalid workflow owners as non-retryable failures.
- Validate owners when workflows are saved.

**Regression evidence:**
- `apps/api/tests/crm.test.ts`
- `apps/api/tests/automation.test.ts`

The faulty role-check variant was removed to verify that the relevant regression test failed, then the validation was restored and the test passed.

**Prevention:** Centralized owner validation is used by manual and automated assignment paths.

**Classification:** Simulated fault reproduced through mutation.

### 3.3 Failed workflow automation

**Area:** Automation engine and worker implementation.

**Scenario:** A sandbox mail dependency becomes unavailable. Retrying from multiple independent mechanisms can cause duplicate side effects or silent failures.

**Root causes addressed:**
- Side effects and execution success must not be committed separately.
- Queue retries and database sweepers must not compete as independent retry authorities.
- Failed executions must retain useful error and attempt information.

**Fix and safeguards:**
- Commit action side effects and successful execution state in one transaction.
- Roll back side effects when an action fails.
- Record failed attempts and schedule retry times.
- Use PostgreSQL `run_at` as the retry source of truth.
- Configure BullMQ jobs with one attempt so the worker controls rescheduling.
- Move exhausted or non-retryable executions to `DEAD`.
- Provide a manual retry mechanism.
- Recover due executions through the worker sweeper after restarts.

**Regression evidence:**
- `apps/api/tests/automation.test.ts`
- `apps/api/tests/worker.test.ts`

**Prevention:** Transaction boundaries, explicit execution states and one retry authority reduce duplicate effects and lost work.

**Classification:** Simulated dependency outage using the automation test mechanism, not a claim of a real production mail outage.

### 3.4 Inaccurate sales forecast

**Area:** `apps/intelligence` analytics implementation.

**Scenario:** An open opportunity whose expected close date is already overdue incorrectly contributes to a future forecast.

**Root cause:** Stale or missing expected-close dates were being treated as reliable future forecast inputs.

**Fix and safeguards:**
- Exclude overdue open opportunities from the forecast.
- Exclude opportunities without an expected close date.
- Report excluded categories separately.
- Accept an explicit `as_of` date for reproducibility.
- Reject unsupported multi-currency aggregation instead of silently summing unlike currencies.
- Use a representative-probability fallback where historical stage samples are too small.

**Regression evidence:**
- `apps/intelligence/tests/test_analytics.py`
- Forecast tests covering overdue and undated opportunities.
- Historical forecast fallback tests.

The faulty variant was reproduced through mutation; the affected tests failed on that variant and passed after restoring the correction.

**Prevention:** Forecast assumptions and excluded records are explicit rather than silently incorporated into totals.

**Classification:** Simulated faulty implementation reproduced through mutation.

### 3.5 Slow import and analytics performance

**Area:** `apps/intelligence/app/core/dedupe.py`

**Actual development issue:** Fuzzy duplicate detection became expensive for large imports when many unrelated companies shared a short company-name prefix.

**Root cause:** The original bucket key grouped too many records together, creating excessive string comparisons and near-quadratic work for the affected workload.

**Fix and safeguards:**
- Use the first three letters of the last name together with the full normalized company key.
- Bound comparisons using `MAX_BUCKET_COMPARISONS = 50`.
- Use `real_quick_ratio()` and `quick_ratio()` to avoid unnecessary expensive comparisons.
- Retain exact email and phone duplicate checks.

**Regression evidence:**
- `apps/intelligence/tests/test_dedupe.py`
- `apps/intelligence/tests/test_benchmark.py`
- `test_regression_similar_company_prefixes_do_not_share_a_bucket`
- `test_import_10k_rows_against_20k_existing_is_fast_and_correct`

**Trade-off:** Company-name typo matching is narrower under the bounded bucket strategy. Exact email and phone matching remain unaffected.

#### Repeated CSV import benchmark

Workload: 10,000 imported rows against 20,000 existing records.

| Run | Measured time |
|---|---:|
| Initial | 8.02 s |
| Repeat 1 | 9.02 s |
| Repeat 2 | 8.70 s |

All three recorded runs passed the 60-second benchmark threshold and the assertion that exactly 199 duplicate rows were detected.

An earlier report recorded a 1.31-second result, while the latest repeated measurements were 8.02–9.02 seconds. These are retained as separate historical observations; identical benchmark conditions have not been established.

#### Analytics computation benchmark

Workload: 50,000 synthetic opportunities passed to the Intelligence service's `compute_all()` calculation.

| Run | Measured time |
|---|---:|
| Initial | 0.60 s |
| Repeat 1 | 0.51 s |
| Repeat 2 | 0.83 s |

All three runs passed the 20-second threshold.

Regression test:
- `apps/intelligence/tests/test_benchmark.py`
- `test_analytics_50k_opportunities_is_fast`

**Evidence limitation:** This benchmark measures in-memory analytics computation. It does not measure the complete reporting API, PostgreSQL query latency, network transfer, or frontend chart rendering.

A measured pre-fix slow-reporting implementation and an end-to-end reporting before/after comparison have not been established. Therefore, the slow-reporting portion remains partially verified.

## 4. Regression test coverage map

| Incident | Main test locations | Covered behavior |
|---|---|---|
| Duplicate imports | `apps/api/tests/imports.test.ts` | Repeated uploads, idempotent commits, late duplicates and retry behavior |
| Lead assignment | `apps/api/tests/crm.test.ts`, `apps/api/tests/automation.test.ts` | Invalid owner roles, authorization and automation assignment |
| Failed automation | `apps/api/tests/automation.test.ts`, `apps/api/tests/worker.test.ts` | Retry handling, failure states, manual retry and worker recovery |
| Forecast | `apps/intelligence/tests/test_analytics.py` | Overdue and undated exclusions, forecast fallback and metrics |
| Performance | `apps/intelligence/tests/test_dedupe.py`, `apps/intelligence/tests/test_benchmark.py` | Duplicate detection correctness, bounded matching and large-input benchmarks |

The API analytics integration tests also verify that the dashboard degrades safely when the Intelligence service is unavailable, instead of returning invented forecast numbers.

## 5. Previously recorded test execution evidence

The following test totals were recorded during earlier project verification:

| Test area | Passed |
|---|---:|
| API | 229 |
| Web | 17 |
| Python | 91 |
| Database integrity | 39 |
| End-to-end | 10 |
| **Total passed** | **386** |
| Optional screenshot test | 1 skipped |

These are previously recorded results, not a fresh test execution performed while creating this document. Re-run the suites before final submission if an up-to-date test capture is required.

A previously observed GitHub Actions CI run also showed its displayed jobs green. CI evidence should be retained with its associated commit/run rather than presented as proof of a new run.

## 6. Design and reliability decisions

The incident work demonstrates several cross-cutting engineering decisions:

- **Data integrity:** Database constraints complement application validation.
- **Idempotency:** Duplicate requests and repeated commits are handled safely.
- **Authorization:** Assignment and record visibility are enforced server-side.
- **Transactions:** Automation side effects and state transitions are kept consistent.
- **Retry safety:** A single retry authority prevents competing retry mechanisms.
- **Forecast correctness:** Missing, stale and incompatible data is handled explicitly.
- **Performance controls:** Fuzzy comparisons are bounded and benchmarked.
- **Graceful degradation:** Dashboard forecast failure is communicated instead of replaced with fabricated values.

## 7. Known limitations and honest completion status

1. Four incidents are controlled simulations or faulty variants, not real production outages.
2. The actual performance issue demonstrated in Incident 05 concerns CSV duplicate detection/import processing.
3. The 50K analytics benchmark is in-memory computation, not a full API-to-database reporting benchmark.
4. The earlier 1.31-second import result has not been reproduced in the latest repeated runs.
5. Production deployment and live production observability are outside the evidence presented here.
6. A final live demonstration and evaluator-requested code change still need to be performed during review.

**Assessment 15 conclusion:** The duplicate import, lead assignment, automation and forecasting scenarios have documented fixes and regression coverage. Import performance has a documented development-time fix and benchmark coverage. Analytics computation has separate large-input benchmark evidence. The complete slow-reporting API/database performance path remains unverified and is explicitly recorded as a limitation.

## 8. Demonstration checklist

- [ ] Show repeated CSV upload behavior and idempotent commit.
- [ ] Demonstrate rejection of an invalid lead owner.
- [ ] Show automation failure, retry progression and DEAD execution handling.
- [ ] Show forecast exclusion of overdue and undated opportunities.
- [ ] Run the CSV import benchmark and analytics benchmark.
- [ ] Explain the difference between analytics computation timing and end-to-end reporting latency.
- [ ] Explain which scenarios are simulated and which issue occurred during development.
- [ ] Be prepared to make a small evaluator-requested change and add or update a regression test.

---

**Related detailed reports:**
- `01-duplicate-imports.md`
- `02-incorrect-lead-assignment.md`
- `03-failed-automation.md`
- `04-inaccurate-forecast.md`
- `05-slow-reporting.md`
