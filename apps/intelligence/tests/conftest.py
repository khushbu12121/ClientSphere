import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

SAMPLES = ROOT.parents[1] / "samples" / "csv"

DEFAULT_MAPPING = {
    "First Name": "first_name", "Last Name": "last_name", "Email": "email", "Phone": "phone",
    "Company": "company_name", "Title": "job_title", "Lead Source": "source", "Employees": "employee_count",
}


@pytest.fixture
def mixed_csv() -> str:
    return (SAMPLES / "leads-mixed.csv").read_text(encoding="utf-8")


@pytest.fixture
def valid_csv() -> str:
    return (SAMPLES / "leads-valid.csv").read_text(encoding="utf-8")
