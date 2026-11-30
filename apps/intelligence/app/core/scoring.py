"""Configurable, explainable lead scoring.

score = clamp(base + Σ factor points, 0, 100)
Every point added or removed is returned as a ScoreFactor so users can see *why*.
"""

from __future__ import annotations

import re
from typing import Mapping

from app.core.normalize import is_business_email
from app.models import LeadScore, ScoreFactor, ScoringConfig


def _matches_keyword(title: str, keyword: str) -> bool:
    return re.search(rf"(?<![a-z]){re.escape(keyword)}(?![a-z])", title) is not None


def score_lead(lead: Mapping[str, object], config: ScoringConfig | None = None) -> LeadScore:
    """Score a *normalized* lead dict (keys as in models.LEAD_FIELDS)."""
    cfg = config or ScoringConfig()
    factors: list[ScoreFactor] = [ScoreFactor(factor="base", points=cfg.base_points, reason="Starting score")]

    email = lead.get("email")
    if email:
        factors.append(ScoreFactor(factor="valid_email", points=cfg.has_valid_email, reason="Has a valid email"))
        if is_business_email(str(email)):
            factors.append(ScoreFactor(factor="business_email", points=cfg.business_email,
                                       reason=f"Business domain ({str(email).split('@')[1]})"))
    if lead.get("phone"):
        factors.append(ScoreFactor(factor="valid_phone", points=cfg.has_valid_phone, reason="Has a valid phone"))
    if lead.get("company_name"):
        factors.append(ScoreFactor(factor="has_company", points=cfg.has_company, reason="Company provided"))

    source = str(lead.get("source") or "").lower()
    if source:
        pts = cfg.source_points.get(source)
        if pts is None:
            factors.append(ScoreFactor(factor="source", points=0, reason=f"Source '{source}' has no configured weight"))
        elif pts:
            factors.append(ScoreFactor(factor="source", points=pts, reason=f"Source: {source}"))

    title = str(lead.get("job_title") or "").lower()
    if title:
        for rule in cfg.seniority_rules:  # first matching rule wins, so order = priority
            hit = next((k for k in rule.keywords if _matches_keyword(title, k.lower())), None)
            if hit:
                factors.append(ScoreFactor(factor="seniority", points=rule.points, reason=f"Title contains '{hit}'"))
                break

    employees = lead.get("employee_count")
    if isinstance(employees, int):
        for threshold, pts in cfg.company_size_points:
            if employees >= threshold:
                factors.append(ScoreFactor(factor="company_size", points=pts, reason=f"{employees} employees (≥ {threshold})"))
                break

    raw_total = sum(f.points for f in factors)
    score = max(0, min(100, raw_total))
    if score != raw_total:
        factors.append(ScoreFactor(factor="clamp", points=score - raw_total, reason="Score limited to 0–100"))
    return LeadScore(score=score, factors=factors, config_version=cfg.version)
