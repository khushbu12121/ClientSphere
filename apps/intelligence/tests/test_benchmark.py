"""Performance + correctness benchmark (Assessments 05/06, Incident 5).

Thresholds are deliberately generous (≈10× the measured time on a laptop) so the test
fails only on algorithmic regressions (e.g. O(n²) dedupe), not on slow CI machines.
Run with timings:  pytest tests/test_benchmark.py -s
"""

import random
import time
from datetime import date, datetime, timedelta, timezone

from app.core.analytics import compute_all
from app.core.lead_import import process_import
from app.models import AnalyticsRequest, ExistingRecord, ImportRequest

FIRST = ["Asha", "Ben", "Chen", "Divya", "Eli", "Farah", "Gita", "Hiro", "Ines", "Jai", "Kofi", "Lea"]
LAST = ["Rao", "Ng", "Smith", "Khan", "Lopez", "Ito", "Okafor", "Singh", "Muller", "Silva", "Kim", "Ali"]


def build_csv(n: int, dup_every: int = 50) -> str:
    rnd = random.Random(42)
    lines = ["First Name,Last Name,Email,Phone,Company,Title,Lead Source"]
    for i in range(n):
        j = i - 1 if i and i % dup_every == 0 else i           # every 50th row duplicates the previous email
        lines.append(f"{rnd.choice(FIRST)},{rnd.choice(LAST)},user{j}@co{j % 500}.example,"
                     f"98{i:08d},Company {i % 500},Manager,website")
    return "\n".join(lines) + "\n"


def test_import_10k_rows_against_20k_existing_is_fast_and_correct():
    existing = [ExistingRecord(id=f"e{i}", entity_type="LEAD", first_name=FIRST[i % 12], last_name=LAST[i % 12],
                               email_normalized=f"old{i}@legacy.example", company_name=f"Company {i % 500}")
                for i in range(20_000)]
    req = ImportRequest(csv_text=build_csv(10_000), existing_records=existing, column_mapping={
        "First Name": "first_name", "Last Name": "last_name", "Email": "email", "Phone": "phone",
        "Company": "company_name", "Title": "job_title", "Lead Source": "source"})
    started = time.perf_counter()
    report = process_import(req)
    elapsed = time.perf_counter() - started
    print(f"\n[benchmark] import 10 000 rows vs 20 000 existing: {elapsed:.2f}s")

    assert report.summary.total_rows == 10_000
    assert report.summary.duplicate_rows == 199          # rows 50, 100, … 9950
    assert report.summary.invalid_rows == 0
    assert elapsed < 60, f"import too slow: {elapsed:.1f}s (algorithmic regression?)"


def test_analytics_50k_opportunities_is_fast():
    rnd = random.Random(7)
    as_of = datetime(2026, 11, 30, tzinfo=timezone.utc)
    stages = [{"id": f"s{i}", "name": f"S{i}", "position": i, "stage_type": "OPEN"} for i in range(4)] + [
        {"id": "won", "name": "Won", "position": 4, "stage_type": "WON"},
        {"id": "lost", "name": "Lost", "position": 5, "stage_type": "LOST"}]
    opps = []
    for i in range(50_000):
        stage = rnd.choice(["s0", "s1", "s2", "s3", "won", "lost"])
        created = as_of - timedelta(days=rnd.randint(10, 300))
        closed = created + timedelta(days=rnd.randint(1, 9)) if stage in ("won", "lost") else None
        hist = [{"to_stage_id": f"s{k}", "changed_at": created + timedelta(hours=k)} for k in range(rnd.randint(1, 4))]
        opps.append({"id": f"o{i}", "owner_id": f"u{i % 20}", "amount": rnd.randint(1, 100) * 1000,
                     "probability": rnd.randint(0, 100), "stage_id": stage, "created_at": created,
                     "closed_at": closed, "expected_close_date": (as_of + timedelta(days=rnd.randint(-30, 90))).date(),
                     "history": hist})
    req = AnalyticsRequest(as_of=as_of, period_start=date(2026, 1, 1), period_end=date(2027, 3, 31),
                           stages=stages, opportunities=opps)
    started = time.perf_counter()
    result = compute_all(req)
    elapsed = time.perf_counter() - started
    print(f"\n[benchmark] analytics over 50 000 opportunities: {elapsed:.2f}s")
    assert result["win_loss"]["won_count"] + result["win_loss"]["lost_count"] > 0
    assert elapsed < 20, f"analytics too slow: {elapsed:.1f}s"
