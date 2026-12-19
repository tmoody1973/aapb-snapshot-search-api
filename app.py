"""AAPB Snapshot Search API.

A FastAPI service over a local snapshot of the American Archive of Public
Broadcasting, harvested from its public OAI-PMH feed. It offers:

  * a friendly search endpoint with facets (GET /search)
  * a Solr-shaped compatibility endpoint modelled on AAPB's /api.json
    (GET /api.json), so code written for the old API keeps working
  * single-record lookup (GET /api/{id})

Run:
    AAPB_DB=snapshot.db uvicorn app:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import os
import re
import time
from typing import Any
from urllib.parse import parse_qs

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

import store

DB_PATH = os.environ.get("AAPB_DB", os.path.join(os.path.dirname(__file__), "snapshot.db"))
DEFAULT_FACETS = ["topics", "states", "producing_organizations", "year", "media_type", "asset_type", "genres"]
FILTER_PARAM = re.compile(r"^f\[(.+?)\](?:\[\])?$|^f\.(.+)$")

app = FastAPI(
    title="AAPB Snapshot Search API",
    description="Search the Online Reading Room records of the American Archive of Public Broadcasting "
                "from a locally harvested OAI-PMH snapshot.",
    version="0.1.0",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "OPTIONS"],
    allow_headers=["*"],
)


def get_db():
    try:
        conn = store.connect(DB_PATH)
    except FileNotFoundError:
        raise HTTPException(503, f"snapshot database not found at {DB_PATH}; run store.py first")
    try:
        yield conn
    finally:
        conn.close()


@app.get("/")
def index(conn=Depends(get_db)):
    return {
        "name": "AAPB Snapshot Search API",
        "version": app.version,
        "source": "https://americanarchive.org/oai.xml (Online Reading Room items)",
        "snapshot": store.db_info(conn),
        "endpoints": {
            "/search": "Friendly search with facets",
            "/facets": "All facet values in the collection",
            "/api.json": "Solr-compatible search (q, f[field][], rows, start, facet, facet.field[], fl)",
            "/api/{id}": "Single record",
            "/health": "Health and record count",
            "/docs": "OpenAPI documentation",
        },
        "filter_fields": store.FACET_FIELDS,
    }


@app.get("/health")
def health(conn=Depends(get_db)):
    n = conn.execute("SELECT COUNT(*) FROM cards").fetchone()[0]
    return {"status": "ok", "records": n, "db": os.path.abspath(DB_PATH)}


@app.get("/facets")
def facets(limit: int = 100, conn=Depends(get_db)):
    out: dict[str, list[dict[str, Any]]] = {}
    for field in store.FACET_FIELDS:
        out[field] = [
            {"value": r["value"], "count": r["n"]}
            for r in conn.execute(
                "SELECT value, COUNT(DISTINCT card_id) n FROM facets "
                "WHERE field=? GROUP BY value_lower ORDER BY n DESC, value LIMIT ?",
                (field, max(1, min(limit, 1000))),
            )
        ]
    return {"facets": out}


@app.get("/search")
def search(
    conn=Depends(get_db),
    q: str = "",
    year_from: int | None = Query(None, ge=1800, le=2100),
    year_to: int | None = Query(None, ge=1800, le=2100),
    state: list[str] | None = Query(None),
    topic: list[str] | None = Query(None),
    station: list[str] | None = Query(None, description="Producing organization"),
    contributing_organization: list[str] | None = Query(None),
    media_type: list[str] | None = Query(None),
    asset_type: list[str] | None = Query(None),
    genre: list[str] | None = Query(None),
    facet: list[str] | None = Query(None, description="Facet fields to count"),
    facet_limit: int = Query(20, ge=1, le=100),
    rows: int = Query(10, ge=0, description="Capped at 100"),
    start: int = Query(0, ge=0),
):
    filters: dict[str, list[str]] = {}
    for field, values in (
        ("states", state),
        ("topics", topic),
        ("producing_organizations", station),
        ("contributing_organizations", contributing_organization),
        ("media_type", media_type),
        ("asset_type", asset_type),
        ("genres", genre),
    ):
        if values:
            filters[field] = values
    if year_from is not None:
        filters["year_min"] = [str(year_from)]
    if year_to is not None:
        filters["year_max"] = [str(year_to)]
    return store.search(
        conn, q=q, filters=filters, rows=rows, start=start,
        facet_fields=facet or DEFAULT_FACETS, facet_limit=facet_limit,
    )



@app.get("/api.json")
def api_json(request: Request, conn=Depends(get_db)):
    """Solr-shaped compatibility endpoint, modelled on AAPB's experimental /api.json."""
    t0 = time.perf_counter()
    raw = parse_qs(request.url.query, keep_blank_values=True)
    q = (raw.get("q") or [""])[0]
    rows = _int_param(raw, "rows", 10, 100)
    start = _int_param(raw, "start", 0, 10_000_000)
    fl = _list_param(raw, "fl")

    filters: dict[str, list[str]] = {}
    for key, values in raw.items():
        m = FILTER_PARAM.match(key)
        if m:
            field = m.group(1) or m.group(2)
            if field in store.FILTER_FIELDS:
                filters.setdefault(field, []).extend(values)
    for lo_key, hi_key, field in (("year_from", "year_to", "year"), ("yearMin", "yearMax", "year")):
        if lo_key in raw or hi_key in raw:
            if lo_key in raw:
                filters["year_min"] = [str(_int_param(raw, lo_key, 1800, 2100))]
            if hi_key in raw:
                filters["year_max"] = [str(_int_param(raw, hi_key, 1800, 2100))]

    facet_on = (raw.get("facet") or ["false"])[0] in ("true", "on", "yes", "1")
    facet_fields = _list_param(raw, "facet.field[]") or _list_param(raw, "facet.field")
    if not facet_fields:
        facet_fields = DEFAULT_FACETS

    result = store.search(
        conn, q=q, filters=filters, rows=rows, start=start,
        facet_fields=facet_fields if facet_on else [], facet_limit=50,
    )
    resp: dict[str, Any] = {
        "responseHeader": {
            "status": 0,
            "QTime": int((time.perf_counter() - t0) * 1000),
            "params": {k: v for k, v in raw.items()},
        },
        "response": {
            "numFound": result["total"],
            "start": result["start"],
            "docs": [store.to_solr_doc(d, fl) for d in result["results"]],
        },
    }
    if facet_on:
        resp["facet_counts"] = {
            "facet_queries": {},
            "facet_fields": {
                field: _flatten(values) for field, values in result["facets"].items()
            },
            "facet_ranges": {},
        }
    return JSONResponse(resp)


@app.get("/api/{identifier}")
def api_record(identifier: str, conn=Depends(get_db)):
    doc = store.get_record(conn, identifier)
    if not doc:
        return JSONResponse(
            status_code=404,
            content={
                "status": "404 Not Found",
                "code": "404",
                "message": f"Record {identifier} not found",
            },
        )
    return store.to_solr_doc(doc)


def _flatten(values: list[dict[str, Any]]) -> list[Any]:
    flat: list[Any] = []
    for item in values:
        flat.extend([item["value"], item["count"]])
    return flat


def _list_param(raw: dict[str, list[str]], key: str) -> list[str]:
    out: list[str] = []
    for v in raw.get(key, []):
        out.extend(p.strip() for p in v.split(",") if p.strip())
    return out


def _int_param(raw: dict[str, list[str]], key: str, default: int, cap: int) -> int:
    try:
        return max(0, min(int((raw.get(key) or [default])[0]), cap))
    except ValueError:
        return default
