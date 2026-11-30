"""Duplicate-candidate detection for imported leads.

Three match types:
  email         exact on normalized email   -> BLOCKING (DB unique index would reject it anyway)
  phone         exact on E.164 phone        -> review (shared office lines are common)
  name_company  fuzzy on "first last | company" using difflib ratio -> review

Fuzzy matching uses *blocking*: records are only compared when they share a bucket
key (first 3 letters of the last name + the full normalized company key), each bucket
compares against at most MAX_BUCKET_COMPARISONS recent records, and cheap
quick_ratio() upper bounds skip the expensive ratio(). Cost stays ~O(n).
History: the first version bucketed on only 3 company characters, so "Company 1..500"
all shared one bucket and 10k rows took > 2 minutes (O(n²)). See tests/test_benchmark.py
and docs/incidents/05-slow-reporting.md.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Iterable

from app.core.normalize import normalize_company
from app.models import DuplicateCandidate, ExistingRecord

MAX_BUCKET_COMPARISONS = 50


@dataclass(frozen=True)
class DedupRecord:
    key: str                      # "row:<n>" or "existing:<id>"
    row_number: int | None
    existing: ExistingRecord | None
    first_name: str | None
    last_name: str | None
    email: str | None
    phone: str | None
    company_key: str | None

    @property
    def name_key(self) -> str:
        return f"{(self.first_name or '').lower()} {(self.last_name or '').lower()}".strip()

    @property
    def bucket(self) -> str | None:
        if not self.last_name:
            return None
        return f"{self.last_name[:3].lower()}|{self.company_key or ''}"


def from_existing(rec: ExistingRecord) -> DedupRecord:
    return DedupRecord(
        key=f"existing:{rec.id}", row_number=None, existing=rec,
        first_name=rec.first_name, last_name=rec.last_name,
        email=rec.email_normalized, phone=rec.phone_normalized,
        company_key=normalize_company(rec.company_name),
    )


def _candidate(match_type: str, other: DedupRecord, similarity: float, blocking: bool) -> DuplicateCandidate:
    return DuplicateCandidate(
        match_type=match_type,  # type: ignore[arg-type]
        against="existing" if other.existing else "file",
        other_row_number=other.row_number,
        existing_id=other.existing.id if other.existing else None,
        existing_entity_type=other.existing.entity_type if other.existing else None,
        similarity=round(similarity, 4),
        blocking=blocking,
    )


def find_duplicates(
    rows: list[DedupRecord], existing: Iterable[DedupRecord], fuzzy_threshold: float = 0.88
) -> dict[int, list[DuplicateCandidate]]:
    """Return {row_number: [candidates]}. A row is only compared with EARLIER rows and existing
    records, so the first occurrence of a duplicate stays importable."""
    by_email: dict[str, DedupRecord] = {}
    by_phone: dict[str, DedupRecord] = {}
    buckets: dict[str, list[DedupRecord]] = defaultdict(list)

    def index(rec: DedupRecord) -> None:
        if rec.email and rec.email not in by_email:
            by_email[rec.email] = rec
        if rec.phone and rec.phone not in by_phone:
            by_phone[rec.phone] = rec
        if rec.bucket:
            buckets[rec.bucket].append(rec)

    for rec in existing:
        index(rec)

    result: dict[int, list[DuplicateCandidate]] = {}
    for rec in rows:
        found: list[DuplicateCandidate] = []
        matched_keys: set[str] = set()

        if rec.email and rec.email in by_email:
            other = by_email[rec.email]
            found.append(_candidate("email", other, 1.0, blocking=True))
            matched_keys.add(other.key)
        if rec.phone and rec.phone in by_phone:
            other = by_phone[rec.phone]
            if other.key not in matched_keys:
                found.append(_candidate("phone", other, 1.0, blocking=False))
                matched_keys.add(other.key)

        if rec.bucket and rec.name_key:
            mine = f"{rec.name_key}|{rec.company_key or ''}"
            best: tuple[float, DedupRecord] | None = None
            for other in buckets.get(rec.bucket, [])[-MAX_BUCKET_COMPARISONS:]:
                if other.key in matched_keys or not other.name_key:
                    continue
                matcher = SequenceMatcher(None, mine, f"{other.name_key}|{other.company_key or ''}")
                if matcher.real_quick_ratio() < fuzzy_threshold or matcher.quick_ratio() < fuzzy_threshold:
                    continue
                ratio = matcher.ratio()
                if ratio >= fuzzy_threshold and (best is None or ratio > best[0]):
                    best = (ratio, other)
            if best:
                found.append(_candidate("name_company", best[1], best[0], blocking=False))

        if found and rec.row_number is not None:
            result[rec.row_number] = found
        index(rec)
    return result
