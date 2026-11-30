"""Analytics tests use a small hand-built dataset where every expected number
was calculated by hand (shown in comments), so the formulas are verifiable."""

from datetime import date, datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from app.core.analytics import compute_all
from app.models import AnalyticsRequest

AS_OF = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)
STAGES = [
    {"id": "s1", "name": "Prospecting", "position": 0, "stage_type": "OPEN"},
    {"id": "s2", "name": "Proposal", "position": 1, "stage_type": "OPEN"},
    {"id": "s3", "name": "Negotiation", "position": 2, "stage_type": "OPEN"},
    {"id": "won", "name": "Won", "position": 3, "stage_type": "WON"},
    {"id": "lost", "name": "Lost", "position": 4, "stage_type": "LOST"},
]


def d(days_ago: float) -> datetime:
    return AS_OF - timedelta(days=days_ago)


def opp(i, stage, amount, prob, created_days_ago, closed_days_ago=None, close_date=None, history=(), owner="u1", reason=None):
    return {"id": f"o{i}", "owner_id": owner, "amount": amount, "probability": prob, "stage_id": stage,
            "created_at": d(created_days_ago), "closed_at": d(closed_days_ago) if closed_days_ago is not None else None,
            "expected_close_date": close_date, "lost_reason": reason,
            "history": [{"to_stage_id": s, "changed_at": d(t)} for s, t in history]}


OPPS = [
    # Won: 10 000, cycle 20 days; went s1->s2->s3->won
    opp(1, "won", 10_000, 100, 30, 10, history=[("s1", 30), ("s2", 25), ("s3", 15), ("won", 10)]),
    # Won: 30 000, cycle 40 days
    opp(2, "won", 30_000, 100, 50, 10, history=[("s1", 50), ("s2", 40), ("won", 10)], owner="u2"),
    # Lost after reaching s2
    opp(3, "lost", 5_000, 0, 40, 5, history=[("s1", 40), ("s2", 30), ("lost", 5)], reason="Price"),
    # Lost after s1 only
    opp(4, "lost", 8_000, 0, 20, 2, history=[("s1", 20), ("lost", 2)], reason="Price"),
    # Open in s3, closes Dec 2026, prob 80 -> commit
    opp(5, "s3", 50_000, 80, 10, close_date=date(2026, 12, 15), history=[("s1", 10), ("s2", 8), ("s3", 3)]),
    # Open in s2, closes Dec 2026, prob 50 -> best case
    opp(6, "s2", 20_000, 50, 5, close_date=date(2026, 12, 20), history=[("s1", 5), ("s2", 2)]),
    # Open in s1, close date in the PAST -> overdue, excluded from forecast
    opp(7, "s1", 99_000, 20, 60, close_date=date(2026, 11, 1), history=[("s1", 60)]),
    # Open in s1, no close date -> undated, excluded
    opp(8, "s1", 7_000, 10, 1, history=[("s1", 1)]),
]

LEADS = [
    {"id": "l1", "status": "NEW", "score": 80, "created_at": d(0)},
    {"id": "l2", "status": "QUALIFIED", "score": 90, "created_at": d(14)},
    {"id": "l3", "status": "CONVERTED", "score": 70, "created_at": d(3)},
    {"id": "l4", "status": "UNQUALIFIED", "score": 95, "created_at": d(1)},
]


def request(**overrides):
    body = {"as_of": AS_OF, "period_start": date(2026, 11, 1), "period_end": date(2026, 12, 31),
            "stages": STAGES, "opportunities": OPPS, "leads": LEADS}
    body.update(overrides)
    return AnalyticsRequest(**body)


@pytest.fixture(scope="module")
def result():
    return compute_all(request())


def test_win_loss(result):
    wl = result["win_loss"]
    assert (wl["won_count"], wl["lost_count"]) == (2, 2)
    assert wl["won_amount"] == 40_000 and wl["lost_amount"] == 13_000
    assert wl["win_rate"] == 0.5                       # 2 / (2 + 2)
    assert wl["lost_reasons"] == {"Price": 2}
    assert {o["owner_id"]: o["win_rate"] for o in wl["by_owner"]} == {"u1": 0.3333, "u2": 1.0}


def test_velocity(result):
    v = result["velocity"]
    assert v["open_deals"] == 4
    assert v["average_won_deal_size"] == 20_000        # (10k + 30k) / 2
    assert v["average_sales_cycle_days"] == 30         # (20 + 40) / 2
    assert v["sales_velocity_per_day"] == 1333.33      # 4 × 20 000 × 0.5 / 30


def test_stage_conversion(result):
    rows = {r["stage"]: r for r in result["stage_conversion"]}
    # reached: s1=8 (all), s2 = o1,o2,o3,o5,o6 = 5, s3 = o1,o2(won => all),o5 = 3, won = 2
    assert (rows["Prospecting"]["reached"], rows["Prospecting"]["advanced"]) == (8, 5)
    assert rows["Prospecting"]["conversion_rate"] == 0.625
    assert (rows["Proposal"]["reached"], rows["Proposal"]["advanced"]) == (5, 3)
    assert (rows["Negotiation"]["reached"], rows["Negotiation"]["advanced"], rows["Negotiation"]["next_stage"]) == (3, 2, "Won")


def test_forecast_excludes_overdue_and_undated(result):
    f = result["forecast"]
    dec = f["by_month"]["2026-12"]
    assert dec["deals"] == 2
    assert dec["pipeline_amount"] == 70_000
    assert dec["weighted"] == 50_000                   # 50k×0.8 + 20k×0.5
    assert dec["commit"] == 50_000 and dec["best_case"] == 20_000 and dec["pipeline"] == 0
    assert f["excluded_overdue"] == {"count": 1, "amount": 99_000}
    assert f["excluded_undated"] == {"count": 1, "amount": 7_000}
    assert f["closed_won_in_period"] == 40_000
    assert f["totals"]["weighted"] == 50_000


def test_historical_forecast_uses_fallback_when_sample_too_small(result):
    f = result["forecast"]
    # Closed deals reaching Negotiation: o1, o2 only (2 < 3) -> fallback for o5.
    # Closed deals reaching Proposal: o1, o2, o3 = 3 -> rate 2/3 used for o6 = 13 333.33
    assert f["stage_win_rates"]["Proposal"] == {"win_rate": 0.6667, "closed_sample": 3}
    assert f["historical_rate_fallbacks"] == 1
    assert f["totals"]["historical_weighted"] == round(40_000 + 20_000 * 2 / 3, 2)


def test_lead_metrics_and_priority(result):
    leads = result["leads"]
    assert leads["leads_created"] == 4
    assert leads["qualification_rate"] == 0.5          # (QUALIFIED + CONVERTED) / 4
    assert leads["lead_to_opportunity_rate"] == 0.25
    pr = result["lead_priority"]
    assert [p["lead_id"] for p in pr] == ["l1", "l2"]  # converted + unqualified excluded
    assert pr[0]["priority"] == 80.0                   # age 0 -> factor 1
    assert pr[1]["priority"] == 45.0                   # 90 × 0.5^(14/14)


def test_no_data_returns_none_with_reason_not_fake_zero():
    r = compute_all(request(opportunities=[], leads=[]))
    assert r["win_loss"]["win_rate"] is None and r["win_loss"]["win_rate_reason"]
    assert r["velocity"]["sales_velocity_per_day"] is None and r["velocity"]["reason"] == "no won deals in the period"
    assert r["leads"]["qualification_rate"] is None
    assert all(s["conversion_rate"] is None for s in r["stage_conversion"])


def test_reproducible():
    assert compute_all(request()) == compute_all(request())


@pytest.mark.parametrize("override,msg", [
    ({"period_end": date(2026, 10, 1)}, "period_end"),
    ({"opportunities": [{**OPPS[0], "stage_id": "ghost"}]}, "unknown stage"),
    ({"opportunities": [OPPS[0], {**OPPS[1], "currency": "EUR"}]}, "more than one currency"),
    ({"opportunities": [{**OPPS[0], "probability": 150}]}, "less than or equal to 100"),
    ({"opportunities": [{**OPPS[0], "amount": -1}]}, "greater than or equal to 0"),
    ({"as_of": datetime(2026, 11, 30)}, "timezone"),
    ({"stages": STAGES[:1]}, "at least 2"),
])
def test_invalid_requests_rejected(override, msg):
    with pytest.raises(ValidationError, match=msg):
        request(**override)
