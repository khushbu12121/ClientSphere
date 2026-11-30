"""Sales-intelligence calculations (Assessment 06).

Rules that make results trustworthy:
  * Pure functions of the request => same input, same output (reproducible).
  * `as_of` replaces "now" everywhere; nothing reads the system clock.
  * When a metric has no data it is returned as None with a reason — never a made-up 0.
  * Single pass over opportunities/history (O(n + h)); see Incident 5 for the slow version.
Formulas are documented in docs/assessments/06-sales-intelligence.md.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime
from statistics import mean
from typing import Any

from app.models import AnalyticsRequest, LeadIn, OpportunityIn, StageInfo

COMMIT_MIN_PROBABILITY = 75
BEST_CASE_MIN_PROBABILITY = 40
MIN_SAMPLE_FOR_HISTORICAL_RATE = 3

ASSUMPTIONS = [
    "All amounts are in a single currency (multi-currency requests are rejected).",
    "Closed metrics (win rate, cycle, deal size) use deals whose closed_at falls inside the period.",
    "Win rate = won / (won + lost). Open deals are excluded.",
    "Sales cycle = closed_at − created_at in days, for won deals.",
    "Sales velocity = open deals × average won deal size × win rate ÷ average sales cycle (value per day).",
    "A deal 'reached' an open stage if its history or current stage is at that position or later; won deals reached every open stage.",
    "Forecast counts OPEN deals with expected_close_date inside the period. Overdue (close date before as_of) and undated deals are reported separately and NOT counted.",
    "Weighted forecast = Σ amount × rep probability ÷ 100. Historical forecast uses each stage's observed win rate when ≥ 3 closed deals passed through it, else falls back to rep probability.",
    "Lead priority = score × 0.5^(age_days ÷ half_life). CONVERTED and UNQUALIFIED leads are excluded.",
]


def _r(value: float | None, digits: int = 2) -> float | None:
    return None if value is None else round(value, digits)


def _rate(numerator: int, denominator: int) -> float | None:
    return None if denominator == 0 else numerator / denominator


def _in_period(d: date | datetime | None, start: date, end: date) -> bool:
    if d is None:
        return False
    day = d.date() if isinstance(d, datetime) else d
    return start <= day <= end


class _Ctx:
    def __init__(self, req: AnalyticsRequest) -> None:
        self.req = req
        self.stage_by_id: dict[str, StageInfo] = {s.id: s for s in req.stages}
        self.open_stages = sorted((s for s in req.stages if s.stage_type == "OPEN"), key=lambda s: s.position)
        self.open_rank = {s.id: i for i, s in enumerate(self.open_stages)}

    def stage_type(self, opp: OpportunityIn) -> str:
        return self.stage_by_id[opp.stage_id].stage_type

    def furthest_open_rank(self, opp: OpportunityIn) -> int:
        """Index (0-based) of the furthest OPEN stage this deal reached; won deals reach all."""
        if self.stage_type(opp) == "WON":
            return len(self.open_stages) - 1
        ranks = [self.open_rank[h.to_stage_id] for h in opp.history if h.to_stage_id in self.open_rank]
        if opp.stage_id in self.open_rank:
            ranks.append(self.open_rank[opp.stage_id])
        return max(ranks, default=0)


def win_loss(ctx: _Ctx) -> dict[str, Any]:
    req = ctx.req
    closed = [o for o in req.opportunities
              if ctx.stage_type(o) in ("WON", "LOST") and _in_period(o.closed_at, req.period_start, req.period_end)]
    won = [o for o in closed if ctx.stage_type(o) == "WON"]
    lost = [o for o in closed if ctx.stage_type(o) == "LOST"]

    reasons: dict[str, int] = defaultdict(int)
    for o in lost:
        reasons[o.lost_reason or "Not recorded"] += 1

    owners: dict[str, dict[str, float]] = defaultdict(lambda: {"won": 0, "lost": 0, "won_amount": 0.0})
    for o in won:
        owners[o.owner_id]["won"] += 1
        owners[o.owner_id]["won_amount"] += o.amount
    for o in lost:
        owners[o.owner_id]["lost"] += 1
    by_owner = [
        {"owner_id": oid, "won": int(v["won"]), "lost": int(v["lost"]),
         "won_amount": _r(v["won_amount"]), "win_rate": _r(_rate(int(v["won"]), int(v["won"] + v["lost"])), 4)}
        for oid, v in sorted(owners.items())
    ]
    return {
        "won_count": len(won), "lost_count": len(lost),
        "won_amount": _r(sum(o.amount for o in won)), "lost_amount": _r(sum(o.amount for o in lost)),
        "win_rate": _r(_rate(len(won), len(closed)), 4),
        "win_rate_reason": None if closed else "no deals closed in the period",
        "lost_reasons": dict(sorted(reasons.items(), key=lambda kv: (-kv[1], kv[0]))),
        "by_owner": by_owner,
        "_won": won,
    }


def velocity(ctx: _Ctx, wl: dict[str, Any]) -> dict[str, Any]:
    won: list[OpportunityIn] = wl["_won"]
    open_deals = [o for o in ctx.req.opportunities if ctx.stage_type(o) == "OPEN"]
    cycles = [(o.closed_at - o.created_at).total_seconds() / 86400 for o in won if o.closed_at]
    avg_cycle = mean(cycles) if cycles else None
    avg_size = mean(o.amount for o in won) if won else None
    win_rate = wl["win_rate"]

    value = None
    reason = None
    if not won:
        reason = "no won deals in the period"
    elif not open_deals:
        reason = "no open deals"
    elif not avg_cycle:
        reason = "average sales cycle is zero"
    else:
        value = len(open_deals) * avg_size * win_rate / avg_cycle  # type: ignore[operator]
    return {
        "open_deals": len(open_deals),
        "average_won_deal_size": _r(avg_size),
        "win_rate": win_rate,
        "average_sales_cycle_days": _r(avg_cycle),
        "sales_velocity_per_day": _r(value),
        "reason": reason,
    }


def stage_conversion(ctx: _Ctx) -> list[dict[str, Any]]:
    """reached[i] = number of deals that reached open stage i (or further)."""
    n = len(ctx.open_stages)
    reached = [0] * n
    won_total = 0
    for o in ctx.req.opportunities:
        furthest = ctx.furthest_open_rank(o)
        for i in range(furthest + 1):
            reached[i] += 1
        if ctx.stage_type(o) == "WON":
            won_total += 1

    out: list[dict[str, Any]] = []
    for i, stage in enumerate(ctx.open_stages):
        nxt_count = reached[i + 1] if i + 1 < n else won_total
        nxt_name = ctx.open_stages[i + 1].name if i + 1 < n else "Won"
        out.append({
            "stage_id": stage.id, "stage": stage.name, "next_stage": nxt_name,
            "reached": reached[i], "advanced": nxt_count,
            "conversion_rate": _r(_rate(nxt_count, reached[i]), 4),
        })
    return out


def _historical_stage_win_rates(ctx: _Ctx) -> dict[str, tuple[float | None, int]]:
    """P(win | deal reached stage), from CLOSED deals only."""
    n = len(ctx.open_stages)
    closed_reached = [0] * n
    won_reached = [0] * n
    for o in ctx.req.opportunities:
        t = ctx.stage_type(o)
        if t not in ("WON", "LOST"):
            continue
        for i in range(ctx.furthest_open_rank(o) + 1):
            closed_reached[i] += 1
            if t == "WON":
                won_reached[i] += 1
    return {s.id: (_rate(won_reached[i], closed_reached[i]), closed_reached[i]) for i, s in enumerate(ctx.open_stages)}


def forecast(ctx: _Ctx) -> dict[str, Any]:
    req = ctx.req
    as_of_day = req.as_of.date()
    hist = _historical_stage_win_rates(ctx)

    months: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    overdue = {"count": 0, "amount": 0.0}
    undated = {"count": 0, "amount": 0.0}
    totals = defaultdict(float)
    fallbacks = 0

    for o in req.opportunities:
        if ctx.stage_type(o) != "OPEN":
            continue
        if o.expected_close_date is None:
            undated["count"] += 1
            undated["amount"] += o.amount
            continue
        if o.expected_close_date < as_of_day:
            overdue["count"] += 1
            overdue["amount"] += o.amount
            continue
        if not _in_period(o.expected_close_date, req.period_start, req.period_end):
            continue

        weighted = o.amount * o.probability / 100
        rate, sample = hist.get(o.stage_id, (None, 0))
        if rate is None or sample < MIN_SAMPLE_FOR_HISTORICAL_RATE:
            historical = weighted
            fallbacks += 1
        else:
            historical = o.amount * rate

        category = ("commit" if o.probability >= COMMIT_MIN_PROBABILITY
                    else "best_case" if o.probability >= BEST_CASE_MIN_PROBABILITY else "pipeline")
        for bucket in (months[o.expected_close_date.strftime("%Y-%m")], totals):
            bucket["deals"] += 1
            bucket["pipeline_amount"] += o.amount
            bucket["weighted"] += weighted
            bucket["historical_weighted"] += historical
            bucket[category] += o.amount

    closed_won = sum(o.amount for o in req.opportunities
                     if ctx.stage_type(o) == "WON" and _in_period(o.closed_at, req.period_start, req.period_end))

    def fmt(b: dict[str, float]) -> dict[str, Any]:
        return {"deals": int(b.get("deals", 0)), **{k: _r(b.get(k, 0.0)) for k in
                ("pipeline_amount", "weighted", "historical_weighted", "commit", "best_case", "pipeline")}}

    return {
        "by_month": {m: fmt(b) for m, b in sorted(months.items())},
        "totals": fmt(totals),
        "closed_won_in_period": _r(closed_won),
        "excluded_overdue": {"count": overdue["count"], "amount": _r(overdue["amount"])},
        "excluded_undated": {"count": undated["count"], "amount": _r(undated["amount"])},
        "historical_rate_fallbacks": fallbacks,
        "stage_win_rates": {
            ctx.stage_by_id[sid].name: {"win_rate": _r(rate, 4), "closed_sample": sample}
            for sid, (rate, sample) in hist.items()
        },
    }


def lead_metrics(req: AnalyticsRequest) -> dict[str, Any]:
    in_period = [l for l in req.leads if _in_period(l.created_at, req.period_start, req.period_end)]
    total = len(in_period)
    by_status: dict[str, int] = defaultdict(int)
    for l in in_period:
        by_status[l.status] += 1
    qualified_or_better = by_status["QUALIFIED"] + by_status["CONVERTED"]
    return {
        "leads_created": total,
        "by_status": dict(sorted(by_status.items())),
        "qualification_rate": _r(_rate(qualified_or_better, total), 4),
        "lead_to_opportunity_rate": _r(_rate(by_status["CONVERTED"], total), 4),
        "reason": None if total else "no leads created in the period",
    }


def lead_priority(req: AnalyticsRequest, limit: int = 20) -> list[dict[str, Any]]:
    ranked = []
    for l in req.leads:
        if l.status in ("CONVERTED", "UNQUALIFIED"):
            continue
        age_days = max(0.0, (req.as_of - l.created_at).total_seconds() / 86400)
        decay = 0.5 ** (age_days / req.lead_priority_half_life_days)
        ranked.append(_priority_row(l, age_days, decay))
    ranked.sort(key=lambda r: (-r["priority"], r["lead_id"]))
    return ranked[:limit]


def _priority_row(l: LeadIn, age_days: float, decay: float) -> dict[str, Any]:
    return {
        "lead_id": l.id, "name": " ".join(p for p in (l.first_name, l.last_name) if p) or None,
        "status": l.status, "owner_id": l.owner_id, "score": l.score,
        "age_days": _r(age_days, 1), "recency_factor": _r(decay, 4),
        "priority": _r(l.score * decay, 2),
        "explanation": f"score {l.score} × recency {decay:.2f} (age {age_days:.1f} days)",
    }


def compute_all(req: AnalyticsRequest) -> dict[str, Any]:
    ctx = _Ctx(req)
    wl = win_loss(ctx)
    result = {
        "as_of": req.as_of.isoformat(),
        "period": {"start": req.period_start.isoformat(), "end": req.period_end.isoformat()},
        "win_loss": {k: v for k, v in wl.items() if not k.startswith("_")},
        "velocity": velocity(ctx, wl),
        "stage_conversion": stage_conversion(ctx),
        "forecast": forecast(ctx),
        "leads": lead_metrics(req),
        "lead_priority": lead_priority(req),
        "assumptions": ASSUMPTIONS,
    }
    return result
