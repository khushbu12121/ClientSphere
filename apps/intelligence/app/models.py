"""Pydantic request/response models. These are the service's public contract with the Express API."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_IMPORT_ROWS = 10_000
MAX_CSV_BYTES = 5 * 1024 * 1024

LEAD_FIELDS = (
    "first_name", "last_name", "email", "phone", "company_name", "job_title",
    "source", "website", "employee_count", "country",
)
REQUIRED_LEAD_FIELDS = ("first_name", "last_name")


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


# ---------------------------------------------------------------- scoring config
class SeniorityRule(StrictModel):
    keywords: list[str] = Field(min_length=1)
    points: int = Field(ge=-100, le=100)


class ScoringConfig(StrictModel):
    """Configurable lead-scoring weights. Defaults are documented in docs/assessments/05-lead-processing.md."""

    version: str = "default-v1"
    base_points: int = Field(default=10, ge=0, le=100)
    has_valid_email: int = Field(default=10, ge=0, le=100)
    business_email: int = Field(default=10, ge=0, le=100)
    has_valid_phone: int = Field(default=10, ge=0, le=100)
    has_company: int = Field(default=5, ge=0, le=100)
    source_points: dict[str, int] = Field(
        default_factory=lambda: {
            "referral": 25, "event": 20, "webinar": 15, "website": 15, "lead_capture": 15,
            "linkedin": 10, "cold_call": 5, "purchased_list": 0,
        }
    )
    seniority_rules: list[SeniorityRule] = Field(
        default_factory=lambda: [
            SeniorityRule(keywords=["ceo", "cto", "cfo", "coo", "cio", "cmo", "founder", "owner", "president"], points=25),
            SeniorityRule(keywords=["vp", "vice president", "head", "director"], points=18),
            SeniorityRule(keywords=["manager", "lead"], points=10),
            SeniorityRule(keywords=["intern", "student"], points=-10),
        ]
    )
    company_size_points: list[tuple[int, int]] = Field(
        default_factory=lambda: [(1000, 15), (200, 10), (50, 5)],
        description="(minimum employees, points) pairs, highest threshold first; first match wins",
    )

    @field_validator("source_points")
    @classmethod
    def _sources_lowercase(cls, v: dict[str, int]) -> dict[str, int]:
        for key, points in v.items():
            if key != key.lower():
                raise ValueError(f"source key '{key}' must be lowercase")
            if not -100 <= points <= 100:
                raise ValueError(f"points for source '{key}' must be between -100 and 100")
        return v

    @field_validator("company_size_points")
    @classmethod
    def _sorted_thresholds(cls, v: list[tuple[int, int]]) -> list[tuple[int, int]]:
        thresholds = [t for t, _ in v]
        if thresholds != sorted(thresholds, reverse=True):
            raise ValueError("company_size_points thresholds must be sorted highest first")
        return v


class ScoreFactor(BaseModel):
    factor: str
    points: int
    reason: str


class LeadScore(BaseModel):
    score: int = Field(ge=0, le=100)
    factors: list[ScoreFactor]
    config_version: str


# ---------------------------------------------------------------- imports
class ExistingRecord(StrictModel):
    """A lead/contact that already exists in PostgreSQL, sent by the API for duplicate checks."""

    id: str
    entity_type: Literal["LEAD", "CONTACT"]
    first_name: str | None = None
    last_name: str | None = None
    email_normalized: str | None = None
    phone_normalized: str | None = None
    company_name: str | None = None


class ImportRequest(StrictModel):
    csv_text: str = Field(min_length=1)
    column_mapping: dict[str, str] = Field(
        description="CSV header -> lead field. Unmapped headers are ignored."
    )
    default_country: str | None = Field(default="IN", min_length=2, max_length=2)
    existing_records: list[ExistingRecord] = Field(default_factory=list, max_length=200_000)
    scoring: ScoringConfig = Field(default_factory=ScoringConfig)
    fuzzy_threshold: float = Field(default=0.88, ge=0.5, le=1.0)

    @field_validator("csv_text")
    @classmethod
    def _size_limit(cls, v: str) -> str:
        if len(v.encode("utf-8")) > MAX_CSV_BYTES:
            raise ValueError(f"CSV is larger than {MAX_CSV_BYTES // (1024 * 1024)} MB")
        return v

    @field_validator("column_mapping")
    @classmethod
    def _valid_targets(cls, v: dict[str, str]) -> dict[str, str]:
        targets = list(v.values())
        unknown = sorted({t for t in targets if t not in LEAD_FIELDS})
        if unknown:
            raise ValueError(f"unknown target field(s): {', '.join(unknown)}")
        dupes = sorted({t for t in targets if targets.count(t) > 1})
        if dupes:
            raise ValueError(f"field(s) mapped more than once: {', '.join(dupes)}")
        missing = [f for f in REQUIRED_LEAD_FIELDS if f not in targets]
        if missing:
            raise ValueError(f"required field(s) not mapped: {', '.join(missing)}")
        return v


class DuplicateCandidate(BaseModel):
    match_type: Literal["email", "phone", "name_company"]
    against: Literal["file", "existing"]
    other_row_number: int | None = None
    existing_id: str | None = None
    existing_entity_type: str | None = None
    similarity: float = Field(ge=0, le=1)
    blocking: bool = Field(description="True => row must not be imported automatically")


class ImportRowResult(BaseModel):
    row_number: int = Field(description="1-based, header row excluded")
    status: Literal["VALID", "INVALID", "DUPLICATE"]
    raw: dict[str, str]
    normalized: dict[str, str | int | None] | None = None
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    duplicates: list[DuplicateCandidate] = Field(default_factory=list)
    score: LeadScore | None = None


class ImportSummary(BaseModel):
    total_rows: int
    valid_rows: int
    invalid_rows: int
    duplicate_rows: int
    error_counts: dict[str, int]


class ImportReport(BaseModel):
    summary: ImportSummary
    rows: list[ImportRowResult]
    unmapped_headers: list[str]
    processing_ms: float


# ---------------------------------------------------------------- analytics
class StageInfo(StrictModel):
    id: str
    name: str
    position: int = Field(ge=0)
    stage_type: Literal["OPEN", "WON", "LOST"]


class StageChange(StrictModel):
    to_stage_id: str
    changed_at: AwareDatetime


class OpportunityIn(StrictModel):
    id: str
    owner_id: str
    amount: float = Field(ge=0)
    currency: str = Field(default="USD", pattern=r"^[A-Z]{3}$")
    probability: int = Field(ge=0, le=100)
    stage_id: str
    created_at: AwareDatetime
    closed_at: AwareDatetime | None = None
    expected_close_date: date | None = None
    lost_reason: str | None = None
    history: list[StageChange] = Field(default_factory=list)


class LeadIn(StrictModel):
    id: str
    status: Literal["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED", "CONVERTED"]
    score: int = Field(ge=0, le=100)
    created_at: AwareDatetime
    source: str | None = None
    owner_id: str | None = None
    first_name: str | None = None
    last_name: str | None = None


class AnalyticsRequest(StrictModel):
    as_of: AwareDatetime = Field(description="Calculations are relative to this instant => reproducible")
    period_start: date
    period_end: date
    stages: list[StageInfo] = Field(min_length=2)
    opportunities: list[OpportunityIn] = Field(default_factory=list, max_length=500_000)
    leads: list[LeadIn] = Field(default_factory=list, max_length=500_000)
    lead_priority_half_life_days: float = Field(default=14.0, gt=0, le=365)

    @model_validator(mode="after")
    def _consistency(self) -> "AnalyticsRequest":
        if self.period_end < self.period_start:
            raise ValueError("period_end must be on or after period_start")
        stage_ids = {s.id for s in self.stages}
        if len(stage_ids) != len(self.stages):
            raise ValueError("stage ids must be unique")
        positions = [s.position for s in self.stages]
        if len(set(positions)) != len(positions):
            raise ValueError("stage positions must be unique")
        bad = sorted({o.stage_id for o in self.opportunities if o.stage_id not in stage_ids})
        if bad:
            raise ValueError(f"opportunities reference unknown stage ids: {', '.join(bad[:5])}")
        currencies = {o.currency for o in self.opportunities}
        if len(currencies) > 1:
            raise ValueError(
                "opportunities use more than one currency; convert to a single currency first "
                f"(found {', '.join(sorted(currencies))})"
            )
        return self
