import pytest
from pydantic import ValidationError

from app.core.lead_import import CsvFormatError, parse_csv, process_import
from app.models import ExistingRecord, ImportRequest
from tests.conftest import DEFAULT_MAPPING

EXISTING = [
    ExistingRecord(id="60000000-0000-4000-8000-000000000001", entity_type="CONTACT", first_name="Priya",
                   last_name="Sharma", email_normalized="priya.sharma@northwind.example", company_name="Northwind Traders"),
    ExistingRecord(id="70000000-0000-4000-8000-000000000001", entity_type="LEAD", first_name="Arjun",
                   last_name="Mehta", email_normalized="arjun@bluesky.example", company_name="BlueSky Retail"),
]


def run(csv_text: str, mapping=None, existing=None, **kw):
    mapping = dict(mapping or DEFAULT_MAPPING)
    return process_import(ImportRequest(csv_text=csv_text, column_mapping=mapping,
                                        existing_records=existing or [], **kw))


def test_valid_sample_file_all_rows_valid(valid_csv):
    report = run(valid_csv, mapping={**DEFAULT_MAPPING, "Website": "website"})
    assert report.summary.model_dump() == {"total_rows": 4, "valid_rows": 4, "invalid_rows": 0,
                                           "duplicate_rows": 0, "error_counts": {}}
    first = report.rows[0].normalized
    assert first["phone"] == "+919845012345"
    assert first["website"] == "zenith.example"
    assert report.rows[2].normalized["email"] == "sofia.rossi@verdant.example"
    assert report.rows[3].normalized["phone"] == "+919812300400"
    assert all(r.score is not None for r in report.rows)


def test_mixed_sample_file_matches_documented_expectations(mixed_csv):
    report = run(mixed_csv, mapping={**DEFAULT_MAPPING, "Country": "country"}, existing=EXISTING)
    status = {r.row_number: r.status for r in report.rows}
    assert status == {1: "VALID", 2: "DUPLICATE", 3: "INVALID", 4: "INVALID", 5: "VALID",
                      6: "DUPLICATE", 7: "INVALID", 8: "VALID", 9: "VALID"}
    assert report.summary.valid_rows == 4 and report.summary.invalid_rows == 3 and report.summary.duplicate_rows == 2

    rows = {r.row_number: r for r in report.rows}
    # Row 2: in-file duplicate of row 1 by email (case-insensitive)
    assert rows[2].duplicates[0].match_type == "email" and rows[2].duplicates[0].other_row_number == 1
    # Row 6: duplicate of an existing CRM contact
    d6 = rows[6].duplicates[0]
    assert (d6.against, d6.existing_entity_type, d6.blocking) == ("existing", "CONTACT", True)
    # Row 3/4/7: clear, user-safe errors
    assert "first_name is required" in rows[3].errors
    assert any("exactly one '@'" in e for e in rows[4].errors)
    assert any("10 digits" in e for e in rows[7].errors) and any("employee_count" in e for e in rows[7].errors)
    # Row 5: UAE phone used its row-level country
    assert rows[5].normalized["phone"] == "+971501234567"
    # Row 8: fuzzy match to existing lead is a *warning* only
    d8 = rows[8].duplicates[0]
    assert d8.match_type == "name_company" and not d8.blocking and d8.similarity >= 0.88
    # Row 9: formula injection flagged, value kept as plain text
    assert any("formula" in w for w in rows[9].warnings)


def test_unmapped_headers_reported(mixed_csv):
    report = run(mixed_csv)
    assert report.unmapped_headers == ["Country"]


def test_semicolon_delimited_and_bom_supported():
    csv_text = "﻿First Name;Last Name;Email\nAsha;Rao;asha@rao.example\n"
    report = run(csv_text, mapping={"First Name": "first_name", "Last Name": "last_name", "Email": "email"})
    assert report.summary.valid_rows == 1


def test_ragged_row_is_invalid_not_crash():
    csv_text = "First Name,Last Name,Email\nAsha,Rao\nBen,Ng,ben@ng.example,EXTRA\n"
    report = run(csv_text, mapping={"First Name": "first_name", "Last Name": "last_name", "Email": "email"})
    assert [r.status for r in report.rows] == ["INVALID", "INVALID"]
    assert "columns but header has 3" in report.rows[0].errors[0]


def test_blank_lines_skipped():
    csv_text = "First Name,Last Name,Email\n\nAsha,Rao,a@rao.example\n,,\n"
    assert run(csv_text, mapping={"First Name": "first_name", "Last Name": "last_name", "Email": "email"}).summary.total_rows == 1


@pytest.mark.parametrize("csv_text,msg", [
    ("", None),
    ("Email,Email\nx@y.example,z@y.example\n", "duplicate column"),
    ("First Name,,Email\n", "empty column name"),
])
def test_whole_file_errors(csv_text, msg):
    if not csv_text:
        with pytest.raises(ValidationError):
            run(csv_text, mapping={"First Name": "first_name", "Last Name": "last_name"})
        return
    with pytest.raises(CsvFormatError, match=msg):
        parse_csv(csv_text)


def test_mapping_to_missing_header_rejected():
    with pytest.raises(CsvFormatError, match="not found in CSV header"):
        run("First Name,Last Name\nA,B\n", mapping={"First Name": "first_name", "Surname": "last_name"})


@pytest.mark.parametrize("mapping,msg", [
    ({"A": "first_name"}, "required field"),
    ({"A": "first_name", "B": "last_name", "C": "salary"}, "unknown target"),
    ({"A": "first_name", "B": "last_name", "C": "last_name"}, "more than once"),
])
def test_invalid_mapping_rejected(mapping, msg):
    with pytest.raises(ValidationError, match=msg):
        ImportRequest(csv_text="A,B,C\n1,2,3\n", column_mapping=mapping)


def test_row_limit_enforced():
    big = "First Name,Last Name,Email\n" + "".join(f"A,B,u{i}@x.example\n" for i in range(10_001))
    with pytest.raises(CsvFormatError, match="more than 10000"):
        run(big, mapping={"First Name": "first_name", "Last Name": "last_name", "Email": "email"})


def test_same_input_same_output(mixed_csv):
    a = run(mixed_csv, existing=EXISTING).model_dump(exclude={"processing_ms"})
    b = run(mixed_csv, existing=EXISTING).model_dump(exclude={"processing_ms"})
    assert a == b
