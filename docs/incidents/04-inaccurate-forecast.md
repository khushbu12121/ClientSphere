# Incident 04 — Inaccurate forecast (simulated)

| | |
|---|---|
| Type | **Simulated** (Assessment 15). Faulty variant reproduced by mutation; regression tests fail on it. |
| Area | `apps/intelligence/app/core/analytics.py` → `forecast()` |

## Scenario
The December forecast showed $99k more than sales managers expected. The extra came from a deal whose expected close date (1 Nov) had already passed: the rep never updated it.

## Reproduce
Faulty variant: count open deals with `expected_close_date < as_of` in the forecast.
Verified on 2026-11-30: `test_forecast_excludes_overdue_and_undated` and `test_historical_forecast_uses_fallback_when_sample_too_small` **fail** on the faulty variant; restored, all 15 analytics tests pass.

## Root cause
Stale close dates were trusted. A forecast should only contain deals that can still close in the period.

## Fix (implemented)
- Overdue open deals and deals with no close date are **excluded** and reported separately (`excluded_overdue`, `excluded_undated`) so managers can chase them.
- Every calculation takes an explicit `as_of`, so results are reproducible.
- Multi-currency input is rejected rather than silently summed.
- The historical forecast falls back to rep probability when a stage has fewer than 3 closed deals (no fake precision).

## Regression tests
`apps/intelligence/tests/test_analytics.py` (hand-calculated expected values).

## Prevention
The forecast response lists its assumptions (`assumptions` field), shown under the forecast chart in the web app (later session).
