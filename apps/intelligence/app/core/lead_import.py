"""CSV lead-import pipeline: parse -> map -> normalize/validate -> dedupe -> score -> report.

The service never writes to the database. The Express API sends the CSV plus the
org's existing dedup keys, receives this report, shows a preview, and commits the
VALID rows inside one PostgreSQL transaction.
"""

from __future__ import annotations

import csv
import io
import time
from collections import Counter

from app.core.dedupe import DedupRecord, find_duplicates, from_existing
from app.core.normalize import (
    NormalizationError,
    normalize_company,
    normalize_domain,
    normalize_email,
    normalize_name,
    normalize_phone,
    normalize_whitespace,
)
from app.core.scoring import score_lead
from app.models import MAX_IMPORT_ROWS, ImportReport, ImportRequest, ImportRowResult, ImportSummary

FIELD_MAX_LENGTH = {"first_name": 100, "last_name": 100, "company_name": 200, "job_title": 120, "source": 60}
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


class CsvFormatError(ValueError):
    """Whole-file problem (bad header, too many rows). User-safe message."""


def parse_csv(csv_text: str) -> tuple[list[str], list[tuple[int, list[str]]]]:
    """Return (headers, [(row_number, cells)]). Blank lines are skipped; row numbers exclude the header."""
    text = csv_text.lstrip("﻿")
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    reader = csv.reader(io.StringIO(text), dialect)
    try:
        headers = [normalize_whitespace(h) or "" for h in next(reader)]
    except StopIteration:
        raise CsvFormatError("CSV file is empty") from None
    except csv.Error as exc:
        raise CsvFormatError(f"CSV header could not be read: {exc}") from None

    if not any(headers):
        raise CsvFormatError("CSV header row is empty")
    if "" in headers:
        raise CsvFormatError(f"CSV header has an empty column name at position {headers.index('') + 1}")
    lowered = [h.lower() for h in headers]
    dupes = sorted({h for h in headers if lowered.count(h.lower()) > 1})
    if dupes:
        raise CsvFormatError(f"CSV header has duplicate column(s): {', '.join(dupes)}")

    rows: list[tuple[int, list[str]]] = []
    row_number = 0
    try:
        for cells in reader:
            if not cells or all(not c.strip() for c in cells):
                continue
            row_number += 1
            if row_number > MAX_IMPORT_ROWS:
                raise CsvFormatError(f"CSV has more than {MAX_IMPORT_ROWS} data rows; split the file")
            rows.append((row_number, cells))
    except csv.Error as exc:
        raise CsvFormatError(f"CSV is malformed near data row {row_number + 1}: {exc}") from None
    return headers, rows


def _normalize_row(mapped: dict[str, str], default_country: str | None) -> tuple[dict[str, str | int | None], list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    out: dict[str, str | int | None] = {}

    for field in ("first_name", "last_name"):
        out[field] = normalize_name(mapped.get(field))
        if not out[field]:
            errors.append(f"{field} is required")
    out["company_name"] = normalize_whitespace(mapped.get("company_name"))
    out["job_title"] = normalize_whitespace(mapped.get("job_title"))
    src = normalize_whitespace(mapped.get("source"))
    out["source"] = src.lower().replace(" ", "_") if src else "import"

    country = (normalize_whitespace(mapped.get("country")) or default_country or "").upper() or None
    if country and len(country) != 2:
        errors.append("country must be a 2-letter ISO code (e.g. IN, US)")
        country = default_country
    out["country"] = country

    try:
        out["email"] = normalize_email(mapped.get("email"))
    except NormalizationError as exc:
        out["email"] = None
        errors.append(str(exc))
    try:
        out["phone"] = normalize_phone(mapped.get("phone"), country)
    except NormalizationError as exc:
        out["phone"] = None
        errors.append(str(exc))
    if not out["email"] and not out["phone"] and not any(e.startswith(("email", "phone")) for e in errors):
        errors.append("either email or phone is required")

    try:
        out["website"] = normalize_domain(mapped.get("website"))
    except NormalizationError as exc:
        out["website"] = None
        warnings.append(str(exc))

    raw_emp = normalize_whitespace(mapped.get("employee_count"))
    if raw_emp is None:
        out["employee_count"] = None
    else:
        cleaned = raw_emp.replace(",", "").replace("_", "")
        if cleaned.isdigit():
            out["employee_count"] = int(cleaned)
        else:
            out["employee_count"] = None
            errors.append("employee_count must be a whole number ≥ 0")

    for field, limit in FIELD_MAX_LENGTH.items():
        val = out.get(field)
        if isinstance(val, str) and len(val) > limit:
            errors.append(f"{field} is longer than {limit} characters")

    for field in ("first_name", "last_name", "company_name", "job_title"):
        val = mapped.get(field) or ""
        if val.startswith(FORMULA_PREFIXES):
            warnings.append(f"{field} starts with a spreadsheet formula character; it will be stored as plain text")
    return out, errors, warnings


def process_import(req: ImportRequest) -> ImportReport:
    started = time.perf_counter()
    headers, rows = parse_csv(req.csv_text)

    header_lookup = {h.lower(): i for i, h in enumerate(headers)}
    missing_headers = [h for h in req.column_mapping if h.lower() not in header_lookup]
    if missing_headers:
        raise CsvFormatError(f"mapped column(s) not found in CSV header: {', '.join(missing_headers)}")
    mapping = {header_lookup[h.lower()]: target for h, target in req.column_mapping.items()}
    unmapped = [h for i, h in enumerate(headers) if i not in mapping]

    results: list[ImportRowResult] = []
    dedup_rows: list[DedupRecord] = []
    for row_number, cells in rows:
        raw = {headers[i]: (cells[i] if i < len(cells) else "") for i in range(len(headers))}
        if len(cells) != len(headers):
            results.append(ImportRowResult(
                row_number=row_number, status="INVALID", raw=raw,
                errors=[f"row has {len(cells)} columns but header has {len(headers)}"],
            ))
            continue
        mapped = {target: cells[i] for i, target in mapping.items()}
        normalized, errors, warnings = _normalize_row(mapped, req.default_country)
        result = ImportRowResult(
            row_number=row_number, status="INVALID" if errors else "VALID",
            raw=raw, normalized=normalized, errors=errors, warnings=warnings,
        )
        results.append(result)
        if not errors:
            dedup_rows.append(DedupRecord(
                key=f"row:{row_number}", row_number=row_number, existing=None,
                first_name=normalized["first_name"], last_name=normalized["last_name"],  # type: ignore[arg-type]
                email=normalized["email"], phone=normalized["phone"],  # type: ignore[arg-type]
                company_key=normalize_company(normalized["company_name"]),  # type: ignore[arg-type]
            ))

    dupes = find_duplicates(dedup_rows, (from_existing(r) for r in req.existing_records), req.fuzzy_threshold)
    for result in results:
        if result.status != "VALID":
            continue
        result.duplicates = dupes.get(result.row_number, [])
        if any(d.blocking for d in result.duplicates):
            result.status = "DUPLICATE"
        result.score = score_lead(result.normalized or {}, req.scoring)

    error_counts: Counter[str] = Counter(e for r in results for e in r.errors)
    summary = ImportSummary(
        total_rows=len(results),
        valid_rows=sum(r.status == "VALID" for r in results),
        invalid_rows=sum(r.status == "INVALID" for r in results),
        duplicate_rows=sum(r.status == "DUPLICATE" for r in results),
        error_counts=dict(error_counts.most_common()),
    )
    return ImportReport(
        summary=summary, rows=results, unmapped_headers=unmapped,
        processing_ms=round((time.perf_counter() - started) * 1000, 2),
    )
