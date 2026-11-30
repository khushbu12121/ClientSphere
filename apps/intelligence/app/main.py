"""ClientSphere Intelligence service (FastAPI).

Run locally:  uvicorn app.main:app --port 8100 --reload
Docs:         http://localhost:8100/docs
"""

from __future__ import annotations

import json
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.routes import router

logger = logging.getLogger("intelligence")
logging.basicConfig(level=logging.INFO, format="%(message)s")

app = FastAPI(title="ClientSphere Intelligence", version="1.0.0",
              description="Stateless lead processing and sales analytics. Called only by the ClientSphere API.")
app.include_router(router)

_metrics = {"requests_total": 0, "errors_total": 0}


def _error(status_code: int, code: str, message: str, request_id: str, details: object = None) -> JSONResponse:
    body = {"error": {"code": code, "message": message, "requestId": request_id}}
    if details is not None:
        body["error"]["details"] = details
    return JSONResponse(status_code=status_code, content=body, headers={"x-request-id": request_id})


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = request_id
    started = time.perf_counter()
    _metrics["requests_total"] += 1
    try:
        response = await call_next(request)
    except Exception:  # never leak stack traces to clients
        _metrics["errors_total"] += 1
        logger.exception(json.dumps({"level": "error", "requestId": request_id, "msg": "unhandled error"}))
        return _error(500, "INTERNAL_ERROR", "Unexpected error", request_id)
    response.headers["x-request-id"] = request_id
    logger.info(json.dumps({
        "level": "info", "service": "intelligence", "requestId": request_id, "method": request.method,
        "path": request.url.path, "status": response.status_code,
        "durationMs": round((time.perf_counter() - started) * 1000, 1),
    }))
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    details = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return _error(422, "VALIDATION_ERROR", "Request validation failed", request.state.request_id, details)


@app.exception_handler(StarletteHTTPException)
async def http_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    codes = {401: "UNAUTHORIZED", 404: "NOT_FOUND", 422: "UNPROCESSABLE", 503: "UNAVAILABLE"}
    return _error(exc.status_code, codes.get(exc.status_code, "ERROR"), str(exc.detail), request.state.request_id)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "intelligence"}


@app.get("/ready")
def ready() -> dict[str, str]:
    # Stateless service: ready when the process can serve requests.
    return {"status": "ready"}


@app.get("/metrics", response_class=PlainTextResponse)
def metrics() -> str:
    """Prometheus text format."""
    return "".join(f"intelligence_{k} {v}\n" for k, v in _metrics.items())
