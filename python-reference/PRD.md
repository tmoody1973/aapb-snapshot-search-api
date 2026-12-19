# PRD: AAPB Snapshot Search API

**Product:** AAPB Snapshot Search API, a search and filtering service over the American Archive of Public Broadcasting (AAPB), rebuilt from its public OAI-PMH feed.
**Built and tested:** December 19, 2026, against a live harvest of 13,700 records.
**Status:** v0.1, working prototype with 28 passing tests
**Author:** Manus AI

## 1. Summary

The AAPB catalog search works in a browser but not for software. Since 2026, every API and catalog request from a client without a Cloudflare Turnstile cookie gets a 404, including the experimental `/api.json` endpoint that AAPB's own documentation describes. The API's code is still live; a Turnstile check in front of it blocks unverified clients.

This API rebuilds the catalog's search for that same population of records, the Online Reading Room, which is exactly what the OAI feed carries. It runs on a local SQLite database with full-text search, returns results in two shapes (a friendly one and a Solr-compatible one), and answers the same questions the catalog does: keyword search, faceted filtering, and single-record lookup. A query like "Milwaukee" returns in about 0.15 seconds with state, station, and year facets.

It does not circumvent Turnstile. It uses the feed AAPB publishes for harvesting and builds the missing search layer on top.

## 2. Who uses it

| User | How they use it | What they need |
| --- | --- | --- |
| Station Historian Forge Remote service | Calls `/search` from the "From the archive" panels, the Time Machine page, and the anniversary engine | Fast filtered search with card fields ready for the Teamwork Graph |
| Rovo agent and MCP tools | `search_archive` MCP tool calls `/search`; the Station Historian agent's action uses the same results | Stable JSON, predictable filters, plain-language-ready snippets |
| Station developers and the public | Any client that needs AAPB metadata without a Turnstile challenge | CORS, no key, Solr-shaped output for legacy code |
| Codegeist judges | Install the app and run demo queries | Works from a clean install with the bundled snapshot |

## 3. Goals and measures

| Goal | Measure | Current |
| --- | --- | --- |
| Search works without Turnstile | `/search` and `/api.json` answer without a challenge cookie | Done |
| Same filter vocabulary as AAPB | Every facet field in AAPB's Solr schema is a filter here | 9 of 16 (genres pending harvester work) |
| Fast enough for inline panels | p95 under 500 ms on a full snapshot | 0.04 to 0.28 s measured locally |
| Correct enough to trust | Automated tests cover matching, filters, facets, and errors | 28 of 28 pass |
| Easy to run | Two commands from clone to running API | Loader plus one server command |

## 4. Scope

**In scope**

- Keyword search across titles, descriptions, topics, people, and producing organizations.
- Faceted filtering with the AAPB field names: topics, states, producing and contributing organizations, media type, asset type, year, and access type.
- Year-range filtering.
- Solr-compatible `/api.json` responses, including `responseHeader`, `response`, `facet_counts`, `rows`, `start`, and `fl`.
- Single-record lookup with AAPB-style 404 JSON.
- CORS enabled, no API key.
- Atomic rebuild from the harvest file.

**Out of scope**

- Getting around the Turnstile check on AAPB's live site.
- Records outside the Online Reading Room: undigitized or restricted items that OAI does not carry.
- Streaming or hosting audio and video.
- Full-text transcripts.
- Writing to AAPB. This is a read-only snapshot.

## 5. Data source and freshness

| Item | Value |
| --- | --- |
| Source | `https://americanarchive.org/oai.xml?verb=ListRecords`, harvested by `harvest.py` |
| Record coverage | Online Reading Room items (AAPB states this is the only set the OAI feed serves) |
| Fields per record | Identifier, OAI datestamp, title, date, media type, description, subjects, stations, people, holding institution, catalog URL, thumbnail URL |
| Refresh | Re-run the harvester, then rebuild the database. A rebuild of 13,700 records takes about 2 seconds |
| Change detection | The OAI `datestamp` per record; the loader keeps the newest version when an identifier repeats |

Derived fields: `year` comes from the first four digits of the date, `states` from US state names at the end of place tags ("Milwaukee, Wisconsin" gives Wisconsin, and "Dallas, TX" is mapped to Texas), and `asset_type` from the media type. Every record is tagged `access_types: ["online"]`.

## 6. How search behaves

**Matching.** Input is split into words. Each word must match a token in any indexed field, after stemming ("harbor" finds "harbors"). If the exact search finds nothing, the same query retries with prefix matching ("milw" finds Milwaukee). The fallback exists so short typing still works, without the false positives that always-on prefix matching causes: "rent" does not match "current". Apostrophes and punctuation are ignored rather than rejected, so a hostile query is searched as words, not executed.

**Ranking.** Full-text hits are ranked with BM25 weighted toward titles (8.0), then topics (4.0), people (3.0), producing organizations (2.0), and descriptions (1.0). Ties break toward newer years. Searches without keywords sort newest first.

**Filters.** Values inside one filter are OR ("Texas" or "Oklahoma"); different filters are AND (state is Texas and media type is Sound). Filter values match case-insensitively. Facet counts respect the current query and the other filters but ignore the filter on their own field, so choosing "Texas" still shows the other states in the result set. This is the standard Solr behavior.

**Field names.** Output uses AAPB's Solr field names (`topics`, `producing_organizations`, `states`, and so on) so the vocabulary matches what AAPB's own code and documentation use.

## 7. API reference

### `GET /search` (friendly)

| Parameter | Type | Notes |
| --- | --- | --- |
| `q` | string | Keywords; empty returns everything |
| `year_from`, `year_to` | int | Inclusive range on the 4-digit year |
| `state`, `topic`, `station`, `contributing_organization`, `media_type`, `asset_type`, `genre` | repeatable string | `station` means producing organization |
| `facet` | repeatable string | Facet fields to count; defaults to topics, states, producing organizations, year, media type, asset type, genres |
| `facet_limit` | int | Values per facet, 1 to 100, default 20 |
| `rows`, `start` | int | Page size (capped at 100, as AAPB caps its API) and offset |

Response: `q`, `filters`, `total`, `start`, `rows`, `results` (full card objects), `facets` (`{field: [{value, count}]}`), `qtime_ms`.

### `GET /api.json` (Solr-compatible)

| Parameter | Notes |
| --- | --- |
| `q` | Keywords |
| `f[field][]` or `f[field]` | Facet filters; `field` is any filter field above |
| `year_from`, `year_to` (or `yearMin`, `yearMax`) | Year range |
| `rows`, `start` | Same caps and defaults as AAPB (10, max 100) |
| `facet=true`, `facet.field[]` | Turns on `facet_counts`; defaults to the friendly facet set |
| `fl=id,title,...` | Limits returned fields |

Response: `responseHeader` (status, QTime, echoed params), `response` (`numFound`, `start`, `docs`), and `facet_counts.facet_fields` in Solr's flat `[value, count, value, count]` form.

### `GET /api/{identifier}`

Returns one record as a Solr-style document. Both `cpb-aacip_513-…` and `cpb-aacip-513-…` forms resolve to the same record. Unknown ids return HTTP 404 with `{"status": "404 Not Found", "code": "404", "message": "Record … not found"}`, the shape AAPB's own API controller uses.

### `GET /facets`, `GET /health`, `GET /docs`

`/facets` lists every value and count in the snapshot. `/health` returns status and record count, and fails with 503 if the database is missing. `/docs` is the generated OpenAPI page.

## 8. Field mapping

| API field (AAPB Solr name) | Source in the OAI MODS record | Notes |
| --- | --- | --- |
| `id`, `identifier` | OAI header `<identifier>` | Normalized to `cpb-aacip-…` with dashes |
| `datestamp` | OAI header `<datestamp>` | Change detection |
| `title` | `titleInfo/title` | Highest BM25 weight |
| `description` | `abstract` | Indexed, not weighted for exact display |
| `date`, `year` | `originInfo/dateCreated` | `year` is the first 4 digits |
| `media_type` | `typeOfResource` | "Moving Image" or "Sound" |
| `asset_type` | Derived from media type | Same values as media_type for now |
| `topics` | `subject` (split on `;`) | AAPB's `topics` field |
| `states` | State names in place tags | Derived; AAPB's `states` field |
| `producing_organizations` | `name` with producing role | AAPB's field of the same name |
| `contributing_organizations` | `location/physicalLocation` | Holding institution |
| `access_types` | Constant `online` | Every OAI record is an Online Reading Room item |
| `catalog_url`, `thumbnail_url` | MODS `identifier` URI, preview URL | Links, not media |
| `people` | Other `name` values | Indexed only; not in AAPB's Solr schema |
| `genres` | MODS `genre` | Not yet parsed by the harvester; facet is empty |

## 9. Example: the catalog query, answered by the API

Your catalog search `catalog?f[access_types][]=online&q=Milwaukee` becomes this call:

```
/api.json?q=Milwaukee&f[access_types][]=online&facet=true&facet.field[]=states&facet.field[]=producing_organizations&facet.field[]=year
```

Live output against the 13,700-record snapshot:

```
numFound 17 | QTime 474 ms (first request, cold)
  2012 | June 8, 2012 6:00pm-7:00pm PDT     | ['NewsHour Productions']
  2011 | February 21, 2011 3:00pm-4:00pm PST | ['NewsHour Productions']
  states {'Washington': 11, 'Wisconsin': 11, 'California': 6, 'New York': 4, ...}
  producing_organizations {'NewsHour Productions': 13, 'KPFA (Radio station : Berkeley, Calif.)': 1, ...}
  year {'2012': 10, '1968': 2, '2010': 2, '2004': 1, '2011': 1}
```

A friendly call, `/search?q=milwaukee&year_from=2010&year_to=2012`, returns 13 records in 156 ms. `/search?q=busing` returns 20 records, led by "On busing : Richmond School Board" (1969), in 108 ms. The full set of live checks is in `demo_output.txt`.

## 10. Performance

Measured on the sandbox host, one uvicorn process, 13,700 records, 150,000 facet rows:

| Query | Time |
| --- | --- |
| `q=television` with year and organization facets | 0.04 s |
| `q=rent` with year range 1970–1979 and topic/year facets | 0.11 s |
| `q=Milwaukee` with the access-type filter and two facets | 0.22 s |
| Empty query, all 7 default facets (whole collection) | 0.28 s |
| Rebuild of the database from JSONL | 1.7 s at 10,800 records |

One real bug surfaced during live testing: facet counts hung when the query combined a full-text match with a filter, because SQLite evaluated the search inside a loop over every facet row. A `MATERIALIZED` common table expression fixed it, from over 20 seconds to under 0.1.

## 11. Acceptance criteria and test results

| Criterion | Test | Result |
| --- | --- | --- |
| Health reports deduplicated record count | `test_health_counts_deduplicated_records` | Pass |
| Keyword search finds records by title and description | `test_keyword_search_milwaukee` | Pass |
| Title matches rank first | `test_title_match_ranks_first` | Pass |
| Prefix fallback works when nothing matches exactly | `test_prefix_match_falls_back_when_no_exact_match` | Pass |
| Prefix matching does not create substring false positives | `test_prefix_does_not_match_substrings_of_words` | Pass |
| Stemming works ("harbor" finds "harbors") | `test_stemming` | Pass |
| People are searchable | `test_people_are_searchable` | Pass |
| Newest datestamp wins for duplicate identifiers | `test_loader_keeps_newest_datestamp` | Pass |
| Hostile queries are searched, not executed | `test_query_with_special_characters_is_safe` | Pass |
| State filter, including postal codes ("TX") | `test_state_filter` | Pass |
| Year range | `test_year_range` | Pass |
| Media type filter | `test_media_type_filter` | Pass |
| Filters combine with the query | `test_filters_combine_with_query` | Pass |
| Filter values match case-insensitively | `test_filter_values_are_case_insensitive` | Pass |
| Facet counts respect the query | `test_facet_counts_respect_query` | Pass |
| Facets ignore their own filter | `test_facet_ignores_its_own_filter` | Pass |
| Pagination returns disjoint pages | `test_pagination` | Pass |
| Rows capped at 100 | `test_rows_capped_at_100` | Pass |
| Solr-compatible shape and fields | `test_solr_compat_basic` | Pass |
| Solr facets and `f[field][]` filters | `test_solr_compat_facets_and_filters` | Pass |
| Solr state filter | `test_solr_compat_state_filter` | Pass |
| `fl` field limiting | `test_solr_compat_fl` | Pass |
| `rows` and `start` | `test_solr_compat_rows_and_start` | Pass |
| Record lookup | `test_record_lookup` | Pass |
| Dash and underscore id forms | `test_record_lookup_accepts_hyphen_or_underscore` | Pass |
| 404 shape matches AAPB | `test_record_404_matches_aapb_shape` | Pass |
| CORS header present | `test_cors_header_present` | Pass |

Run: `.venv/bin/pytest` gives 28 passed.

## 12. Known limits

1. **Reading Room only.** Items AAPB lists but has not put online are in the live catalog and not in this snapshot. The fix is a metadata export from the AAPB team; the OAI feed will not provide them.
2. **Genres are empty.** The harvester does not parse MODS `genre` yet. It is a small change to `harvest.py`.
3. **Stemming is broad.** Porter stemming can match "transition" to "transit". Ranking keeps title matches on top, but a phrase-search option would help editors.
4. **No Wisconsin local audio yet.** The harvest so far contains national items that mention Milwaukee (mostly 2010–2012 *NewsHour* episodes) and no WUWM records. Coverage of the 2016–2021 window will need the station-website adapter and the UWM finding aid, loaded into the same store.
5. **Single-process SQLite.** Fine for one Forge Remote instance. Multiple instances or large snapshots call for Postgres with `tsvector`, or Meilisearch/Typesense.

## 13. Deployment

The service runs inside the Station Historian Forge Remote container. The OAI harvester writes `records.jsonl` on a weekly schedule; `store.py` rebuilds `snapshot.db` in about 2 seconds; the old database is swapped out atomically while uvicorn keeps serving. For a shared deployment, publish `snapshot.db.gz` to object storage and have each instance download it on boot. The Forge app reaches the service over HTTPS with Forge invocation tokens verified at the edge, so the public port can stay closed.

## 14. Roadmap

1. Parse MODS `genre` and `contributor` roles in `harvest.py`, then rebuild.
2. Add the UWM WUWM Records finding aid and Internet Archive items as additional sources in the same tables, with a `source` filter.
3. Add phrase search (`"rent control"`) and a date-decade facet.
4. Email the AAPB team about a metadata export for Wisconsin stations.
5. Optional semantic search: embeddings over title and description with `sqlite-vec`, re-ranked on top of BM25.

## 15. How to run

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python store.py --records ../aapb_harvest/records.jsonl --db snapshot.db
AAPB_DB=./snapshot.db .venv/bin/uvicorn app:app --host 0.0.0.0 --port 8000
.venv/bin/pytest
```

Files: `store.py` (loader and search engine), `app.py` (routes), `tests/test_api.py`, `demo_output.txt` (live checks), `README.md`.

---

## 16. v2 update (December 2026): transcripts and meaning search

The production edition (`explorer/` in this repository, live at https://aapbarch-npuwnltd.manus.space) superseded this FastAPI + SQLite reference with Node/Express/tRPC on MySQL-compatible TiDB. What changed:

- **Transcript search.** AAPB's catalog indexes transcript text in its Solr `text` field. The production app fetches the same public transcript files the catalog reads (`https://s3.amazonaws.com/americanarchive.org/transcripts/{id}/{id}-transcript.{json,txt}`, no credentials) with `harvest/fetch_transcripts.py`: 40,677 transcripts, 1.26 billion characters. `in=transcript|metadata|all` scopes keyword search; results carry a ~300-character snippet and `matchSource`. Full text is never returned.
- **Meaning search.** `semantic=1` ranks records by cosine similarity to a local MiniLM-L6-v2 embedding (384-d, quantized, bundled). "affordable apartments for working families" finds "Designing and Building Affordable Housing" (0.43) with no shared keywords.
- **Ask mode.** `GET /api/v1/ask` expands the question into search terms, merges semantic hits, and answers from snippets and metadata with citations.
- **Catalog parity filters.** States, producing and contributing organizations (grouped by state like the catalog sidebar), media type, topic, genre, collection/series, exact date and year range, sort and paging.
- **Full feed harvest.** The OAI harvest was extended past the first partial run to the complete feed (170,000+ records), with a second pass storing raw MODS for genre/series/collection enrichment.

The acceptance criteria in sections 11-12 still describe the reference edition. Endpoint tests for the production app live in `explorer/server/archive.test.ts`.
