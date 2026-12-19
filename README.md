# AAPB Snapshot Search API

A small FastAPI service that searches the American Archive of Public Broadcasting (AAPB) from a local snapshot of its public OAI-PMH feed. It rebuilds the catalog's search and filtering as an open API: keyword search, the same facet fields AAPB's Solr index uses, and a Solr-shaped `/api.json` endpoint so code written for AAPB's experimental API keeps working.

Pipeline: `harvest.py` (OAI-PMH feed to `records.jsonl`) → `store.py` (SQLite + FTS5 + facets) → `app.py` (HTTP API).

It does not call `americanarchive.org` at request time. AAPB's live API and catalog sit behind a Cloudflare Turnstile check, which returns 404 for unverified clients. The OAI feed does not, so `store.py` loads harvested records into SQLite with full-text search (FTS5).

## Quick start

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt

# 1. Harvest (optional if you already have records.jsonl; takes 1.5-3 h for the full feed)
.venv/bin/python harvest.py            # writes data/records.jsonl

# 2. Build the database from harvested records (rebuilds atomically; safe to rerun)
.venv/bin/python store.py --records data/records.jsonl --db snapshot.db

# Run the API
AAPB_DB=./snapshot.db .venv/bin/uvicorn app:app --host 0.0.0.0 --port 8000

# Tests
.venv/bin/pytest
```

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /search` | Friendly search with facets, year range, and named filters |
| `GET /api.json` | Solr-compatible search: `q`, `f[field][]`, `rows`, `start`, `facet`, `facet.field[]`, `fl` |
| `GET /api/{id}` | One record; AAPB-style 404 JSON for unknown ids; accepts `-` or `_` after `cpb-aacip` |
| `GET /facets` | Every facet value and count in the snapshot |
| `GET /health` | Status and record count |
| `GET /docs` | Generated OpenAPI documentation |

## Examples

```bash
# The catalog's Milwaukee search, through the compatibility endpoint
curl -g "http://localhost:8000/api.json?q=Milwaukee&f%5Baccess_types%5D%5B%5D=online&facet=true&facet.field%5B%5D=states"

# Friendly search: Wisconsin items from 1965 to 1975
curl "http://localhost:8000/search?state=Wisconsin&year_from=1965&year_to=1975"

# Rent stories, with topic and year facets
curl "http://localhost:8000/search?q=rent&facet=topics&facet=year"
```

## Files

| File | Role |
| --- | --- |
| `harvest.py` | OAI-PMH harvester for the AAPB Online Reading Room feed |
| `store.py` | Loader (JSONL to SQLite + FTS5 + facets) and search engine |
| `app.py` | FastAPI routes |
| `tests/test_api.py` | 28 tests over crafted fixtures |
| `demo_output.txt` | Output of live checks against the harvest snapshot |
| `AAPB_Search_API_PRD.md` | Product requirements, API reference, test results |

## Known limits

The snapshot holds only Online Reading Room items, which is what the OAI feed carries. Genres are empty until the harvester parses the MODS `<genre>` element. Audio and video are not served; records link to AAPB catalog pages. SQLite serves one process comfortably; move to Postgres or Meilisearch for multi-instance deployment.
