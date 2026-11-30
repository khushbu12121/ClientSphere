"""HTTP-layer tests (FastAPI TestClient, which uses HTTPX).
Skipped automatically if FastAPI is not installed (e.g. in a sandbox without package access)."""

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

TOKEN = "test-internal-token"
HEADERS = {"x-internal-token": TOKEN}


@pytest.fixture(autouse=True)
def _token(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_INTERNAL_TOKEN", TOKEN)


@pytest.fixture
def client():
    return TestClient(app, raise_server_exceptions=False)


def test_health_and_ready_need_no_token(client):
    assert client.get("/health").json() == {"status": "ok", "service": "intelligence"}
    assert client.get("/ready").status_code == 200


def test_missing_or_wrong_token_is_401(client):
    for headers in ({}, {"x-internal-token": "wrong"}):
        res = client.post("/v1/leads/score", json={"lead": {}}, headers=headers)
        assert res.status_code == 401
        assert res.json()["error"]["code"] == "UNAUTHORIZED"


def test_request_id_is_echoed(client):
    res = client.get("/health", headers={"x-request-id": "req-123"})
    assert res.headers["x-request-id"] == "req-123"


def test_import_analyze_success(client, mixed_csv):
    from tests.conftest import DEFAULT_MAPPING
    res = client.post("/v1/leads/import/analyze", headers=HEADERS,
                      json={"csv_text": mixed_csv, "column_mapping": DEFAULT_MAPPING})
    assert res.status_code == 200
    body = res.json()
    assert body["summary"]["total_rows"] == 9
    assert body["rows"][1]["status"] == "DUPLICATE"


def test_validation_error_format_has_no_stack_trace(client):
    res = client.post("/v1/leads/import/analyze", headers=HEADERS,
                      json={"csv_text": "a,b\n1,2", "column_mapping": {"a": "salary"}})
    assert res.status_code == 422
    err = res.json()["error"]
    assert err["code"] == "VALIDATION_ERROR" and err["details"]
    assert "Traceback" not in res.text


def test_bad_csv_returns_422_with_safe_message(client):
    res = client.post("/v1/leads/import/analyze", headers=HEADERS,
                      json={"csv_text": "Email,Email\nx,y", "column_mapping": {"Email": "first_name"}})
    assert res.status_code == 422


def test_analytics_endpoint(client):
    body = {"as_of": "2026-11-30T12:00:00Z", "period_start": "2026-11-01", "period_end": "2026-12-31",
            "stages": [{"id": "a", "name": "Open", "position": 0, "stage_type": "OPEN"},
                       {"id": "w", "name": "Won", "position": 1, "stage_type": "WON"}],
            "opportunities": [], "leads": []}
    res = client.post("/v1/analytics/sales", headers=HEADERS, json=body)
    assert res.status_code == 200
    assert res.json()["win_loss"]["win_rate"] is None


def test_metrics_endpoint(client):
    client.get("/health")
    assert "intelligence_requests_total" in client.get("/metrics").text
