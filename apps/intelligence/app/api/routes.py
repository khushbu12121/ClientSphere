"""FastAPI routes. Thin layer: validate (Pydantic) -> call pure core function -> return JSON."""

from __future__ import annotations

import hmac
import os
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.core.analytics import compute_all
from app.core.lead_import import CsvFormatError, process_import
from app.core.scoring import score_lead
from app.models import AnalyticsRequest, ImportReport, ImportRequest, LeadScore, ScoringConfig, StrictModel


def require_internal_token(x_internal_token: str | None = Header(default=None)) -> None:
    """Only the Express API may call this service (shared secret, constant-time compare)."""
    expected = os.environ.get("INTELLIGENCE_INTERNAL_TOKEN", "")
    if not expected:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="service token not configured")
    if not x_internal_token or not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid internal token")


router = APIRouter(prefix="/v1", dependencies=[Depends(require_internal_token)])


class ScoreRequest(StrictModel):
    lead: dict[str, Any]
    scoring: ScoringConfig = ScoringConfig()


@router.post("/leads/import/analyze", response_model=ImportReport)
def analyze_import(req: ImportRequest) -> ImportReport:
    try:
        return process_import(req)
    except CsvFormatError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from None


@router.post("/leads/score", response_model=LeadScore)
def score(req: ScoreRequest) -> LeadScore:
    return score_lead(req.lead, req.scoring)


@router.post("/analytics/sales")
def sales_analytics(req: AnalyticsRequest) -> dict[str, Any]:
    return compute_all(req)
