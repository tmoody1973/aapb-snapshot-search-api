# AAPB Archive Explorer — public search API and web app for the American Archive of Public Broadcasting

A public, CORS-open JSON API and search website over the [American Archive of Public Broadcasting](https://americanarchive.org) (AAPB). It rebuilds what the AAPB catalog search does — keyword and **transcript** search, **meaning (semantic) search**, the catalog's facet filters, and a plain-language "ask" mode — from a snapshot harvested out of AAPB's own OAI-PMH feed and its public transcript files. No key, no login, no credentials.

It is the search backbone of **Station Historian**, a Forge app entered in [Atlassian Codegeist 2026](https://codegeist2026.devpost.com/): it lets a public media newsroom (for example WUWM, Milwaukee Public Radio) pull what public broadcasting said about an issue — housing, busing, rent, transit — straight into Jira issues, Confluence planning pages and Rovo agent answers.

- **Website:** https://aapbarch-npuwnltd.manus.space
- **API base:** `https://aapbarch-npuwnltd.manus.space/api/v1`
- **API documentation page:** https://aapbarch-npuwnltd.manus.space/api

## Why a snapshot instead of calling AAPB directly

AAPB's experimental catalog API (`/api.json`) sits behind a Cloudflare Turnstile check that returns 404 to unverified clients, so it cannot be called from a server or a Forge app. Two parts of AAPB do answer plain HTTP:

1. **OAI-PMH feed** — `https://americanarchive.org/oai.xml?verb=ListRecords` returns the full MODS metadata of every Online Reading Room item, 100 per page. A full harvest takes about 3–4 hours (195,764 records in December 2026; it grows as AAPB ingests).
2. **Transcript files** — the catalog's own code (`app/models/transcript_file.rb` and `pb_core_presenter.rb` in [WGBH-MLA/AAPB2](https://github.com/WGBH-MLA/AAPB2)) reads transcripts from a world-readable S3 bucket: `https://s3.amazonaws.com/americanarchive.org/transcripts/{id}/{id}-transcript.{json,txt}`. These are the same texts the catalog's Solr `text` field indexes, which is why AAPB's own "Milwaukee" search finds words that are only spoken. The credentialed `/api/{id}/transcript` endpoint is not needed.

Harvest once, then serve everything from a local database. The live AAPB catalog is never called at request time.

### What the snapshot covers, and what the catalog shows that it doesn't

The OAI feed returns every **Online Reading Room** record (streamable audio and video), 195,764 as of December 2026. AAPB's catalog also lists items that are **on-location only** (watchable at GBH or the Library of Congress), **private**, or **not digitized**. For the Milwaukee query the catalog shows 3,464 online, 6,355 digitized and 7,281 total records; the snapshot serves the first group. That gap is an access limit, not a bug.

Two catalog behaviours are matched so local stations search the way they expect:

- **Full display titles.** PBS Wisconsin's "Constitutional Minutes; Milwaukee desegregation; 106" is stored in MODS as three pieces: a primary title ("106"), a `relatedItem type="series"` ("Constitutional Minutes") and an `relatedItem type="episode"` ("Milwaukee desegregation"). `enrich_mods.py` rebuilds the catalog-style title and keeps every title part searchable, so "Milwaukee desegregation" finds it.
- **Spoken words.** The catalog ranks items by words said on air because its Solr `text` field includes transcript and caption bodies. The snapshot does the same through transcript search; caption files (S3 `captions/{id}/{id}.srt1.srt` or `.vtt`) exist for some video records but were absent for every Wisconsin Public Radio and PBS Wisconsin item sampled.


## Data coverage

| Field | Records | Share |
| --- | --- | --- |
| Any record in the Online Reading Room | 195,764 | 100% |
| Broadcast year | 160,188 | 82% |
| Display title rebuilt from raw MODS (series; episode; part) | 195,764 | 100% |
| Subject terms (`topics` facet) | 96,951 | 49.5% |
| Genres (23 AAPB genre values) | 86,728 | 44.3% |
| Series titles | 141,814 | 72% |
| People (named roles in MODS) | 61,208 | 31% |
| Public transcript | 130,655 | 67% |

Subject terms come from two passes over AAPB's OAI MODS. The first pass saved all 195,764 records; the second kept the raw MODS XML, but the OAI cursor repeats after about 105,100 records in a fresh session, so `harvest/backfill_raw.py` fetches the remaining pages directly by offset token. `harvest/enrich_mods.py` parses both `<topic>` elements and the common `<subject>A; B; C</subject>` form. WUWM is a participating organization in AAPB but has nothing digitized in the Online Reading Room yet, so `/stations/wuwm` returns `recordCount: 0` and `/stations` lists it with `inSnapshot: false`.

## Architecture

```
AAPB OAI-PMH feed ──harvest.py──▶ records.jsonl ──enrich_mods.py──▶ records.enriched.jsonl
                                  (metadata)        (genres, series, collections from raw MODS)
AAPB public S3 transcripts ──fetch_transcripts.py──▶ transcripts.jsonl.gz
                                  (40,000+ transcripts, ~1.2 billion characters)
                                                │
              import-aapb.ts / import-transcripts.ts / embed-records.ts
                                                ▼
              MySQL-compatible database (TiDB) + bundled MiniLM embedder
                                                ▼
        Express + tRPC  ──▶  /api/v1 (public JSON API, CORS open)
                        ──▶  React web app (search, record pages, API docs)
```

| Layer | Technology |
| --- | --- |
| API and web server | Node.js, Express, tRPC |
| Database | MySQL 8 / TiDB through Drizzle ORM (managed TiDB in production) |
| Keyword search | Word-boundary `REGEXP` matching over title, description, topics, people, series and transcript tokens; no FULLTEXT index needed |
| Transcript search | Single-pass token scan of `archive_transcripts.tokens`, 300-character snippets, 5-minute id cache |
| Meaning search | `Xenova/all-MiniLM-L6-v2` (quantized, 23 MB, bundled in `server/model`), in-memory cosine ranking over 384-dimension vectors stored as base64 `TEXT` |
| Ask mode | A chat model rewrites the question into search terms, merges semantic hits, then writes a cited answer from snippets only |

## API

| Endpoint | What it returns |
| --- | --- |
| `GET /api/v1/health` | Status, record count, last import time |
| `GET /api/v1/stats` | Snapshot stats: stations, states, topics, year range, media mix, top states/stations/topics/genres, Milwaukee and Wisconsin counts |
| `GET /api/v1/search` | Paged results with facets, decades, contributing-org-to-state map, query mode |
| `GET /api/v1/records/{id}` | One record: full metadata, transcript summary (sources, character count, excerpt), related records |
| `GET /api/v1/featured` | Curated highlights for the home page |
| `GET /api/v1/ask?q=...` | Plain-language answer with the records it used (20 questions per hour per client, answers cached 6 hours) |
| `GET /api/v1/stations` | Station directory: every organization with its key, name variants, record count and state |
| `GET /api/v1/stations/{key}` | Station profile: coverage years, decades, media mix, top topics and series, newest records |
| `GET /api/v1/stations/{key}/search` | Any `/search` query, limited to the station; facets counted within the station |
| `GET /api/v1/stations/{key}/timeline` | Records per year for the station, optional `topic=`, plus gap years |
| `GET /api/v1/stations/{key}/ask` | `/ask`, limited to the station |

### Stations

AAPB names the same station many ways over the decades: PBS Wisconsin's records are filed under "PBS Wisconsin", "Wisconsin Public Television", "Wisconsin Public Television (WHA-TV)", "WHA-TV (Television station : Madison, Wis.)" and the Wisconsin Educational Communications Board; Wisconsin Public Radio's under "Wisconsin Public Radio" and "WHA (Radio station : Madison, Wis.)". A **station key** groups every variant, so one call covers a station's whole history.

Curated keys: `wpr` (Wisconsin Public Radio), `pbs-wisconsin` (PBS Wisconsin, formerly WPT), `wuwm` (WUWM Milwaukee Public Radio), `wmvs` (Milwaukee PBS, WMVS/WMVT). The registry lives in `shared/stations.ts`; add an entry with its aliases to merge more variants. Every other organization also gets a station page, keyed by a slug of its name (`KUHT-TV (Television station : Houston, Tex.)` → `kuht-tv`, as listed by `/api/v1/stations`). A station page can be requested by key or by exact organization name.

The same keys work as a filter on `/search`: `?stations=wpr,pbs-wisconsin` keeps records that list any variant of either station as producing or contributing organization. Facets on a station query are computed inside the station, so the topic and decade counts describe that station's coverage.

Against the December 2026 snapshot (195,764 records, 130,655 transcripts): `pbs-wisconsin` groups seven name variants into 2,452 records (1965–2023), `wpr` two variants into 2,961 records. Searching "Milwaukee" inside each station returns 943 PBS Wisconsin and 221 WPR records across metadata and transcripts (349 and 72 on metadata alone). AAPB's catalog shows 935 and 194 for the same producers on the same query, and 3,464 online for "Milwaukee" overall; this snapshot returns 3,472.

### `/search` parameters

| Param | Values | Default | Notes |
| --- | --- | --- | --- |
| `q` | text, up to 8 words | — | Matches title, description, topics, people, series, collections, and transcript text |
| `in` | `all`, `metadata`, `transcript` | `all` | Where to look. `all` matches the AAPB catalog, which searches transcripts too |
| `match` | `all`, `any` | `all` | AND or OR between query words |
| `semantic` | `1` | off | Meaning search: ranks every record by embedding similarity, then applies the same filters |
| `min_score` | 0 to 1 | `0.3` | Cosine cutoff for semantic search |
| `states` | e.g. `Wisconsin` | — | State of the producing or contributing organization |
| `producing_orgs` | e.g. `WUWM` | — | Exact organization name (never comma-split; names contain commas) |
| `contributing_orgs` | e.g. `Wisconsin Public Television` | — | Contributor names |
| `stations` | station keys or exact org names, comma-separated, e.g. `wpr,pbs-wisconsin` | — | Any name variant of the station, producing or contributing |
| `media_types` | `Sound`, `Moving Image` | — | Media type |
| `topics` | e.g. `Housing` | — | Subject term |
| `genres` | e.g. `News`, `Interview` | — | Parsed from MODS `<genre>` |
| `collections` | series or collection title | — | MODS `<relatedItem type="series">` |
| `date` | `1974`, `1974-05`, `1974-05-02` | — | Exact year, month or day |
| `year_from`, `year_to` | 4-digit year | — | Range; swapped if reversed |
| `sort` | `relevance`, `newest`, `oldest` | `relevance` with `q`, else `newest` | |
| `page`, `page_size` | | `1`, `20` | `page_size` capped at 100 |

Both snake_case and camelCase spellings work, and repeated (`?states=Iowa&states=Wisconsin`) or comma-separated values are accepted. Dropped or capped values come back in a `notices` array instead of failing silently.

### Response shape

```json
{
  "total": 470,
  "page": 1,
  "pageSize": 3,
  "tookMs": 2480,
  "mode": "keyword",
  "in": "transcript",
  "highlight": ["school", "segregation"],
  "facets": { "states": [], "mediaTypes": [], "genres": [], "topics": [] },
  "decades": [{ "value": "1960s", "count": 41 }],
  "orgStates": { "WUWM": ["Wisconsin"] },
  "results": [
    {
      "id": "cpb-aacip-28-ns0ks6jk1n",
      "title": "On busing : Richmond School Board",
      "year": 1969,
      "mediaType": "Sound",
      "thumbnailUrl": "https://s3.amazonaws.com/americanarchive.org/thumbnail/...",
      "matchSource": "transcript",
      "score": null,
      "snippet": "…parents at verities and probably 85 90 percent of the other community have said they wanted the neighborhood schools…"
    }
  ]
}
```

- Record ids use dashes (`cpb-aacip-500-x63b4b50`); AAPB catalog URLs use the underscore form: `https://americanarchive.org/catalog/cpb-aacip_500-x63b4b50`.
- `matchSource` is `metadata`, `transcript` or `both`; `score` is set only for semantic results.
- Transcript search returns **snippets only** (about 300 characters around a match). Full transcript text is never served.
- Errors are `{ "error": { "code": "...", "message": "..." } }`.

## Examples

```bash
BASE=https://aapbarch-npuwnltd.manus.space/api/v1

# Keyword search across metadata and transcripts, Wisconsin only
curl -G "$BASE/search" --data-urlencode "q=Milwaukee rent" --data-urlencode "states=Wisconsin" --data-urlencode "page_size=5"

# Only what was said on air
curl -G "$BASE/search" --data-urlencode "q=school segregation" --data-urlencode "in=transcript"

# Meaning search: finds housing coverage without the words "apartments" or "working families"
curl -G "$BASE/search" --data-urlencode "q=affordable apartments for working families" --data-urlencode "semantic=1"
# -> "Designing and Building Affordable Housing" (score 0.43), "The Working Poor Families Project Report" (0.41)

# The catalog's Milwaukee page, rebuilt: Wisconsin items, newest first, with facets
curl -G "$BASE/search" --data-urlencode "states=Wisconsin" --data-urlencode "sort=newest"

# Plain-language question (the Time Machine chat)
curl -G "$BASE/ask" --data-urlencode "q=what was Milwaukee public radio saying about busing"
# -> "The AAPB holdings here include two Milwaukee-area public radio items that mention busing.
#     A 1972 report from WUWM (Milwaukee Public Radio) covers 'busing and racial balance' in
#     Milwaukee schools…" plus the records it used

# Stations: directory, profile, search, timeline, ask
curl "$BASE/stations?state=Wisconsin"
curl "$BASE/stations/pbs-wisconsin"                       # profile of every PBS Wisconsin name variant
curl -G "$BASE/stations/pbs-wisconsin/search" --data-urlencode "q=milwaukee" --data-urlencode "year_to=1990"
curl -G "$BASE/stations/wpr/timeline" --data-urlencode "topic=Rent"   # years, counts, gaps
curl -G "$BASE/stations/wpr/ask" --data-urlencode "q=what did WPR air about busing in Madison"

# One record
curl "$BASE/records/cpb-aacip-500-x63b4b50"
```

```js
// From a Forge resolver, Forge Remote function, webtrigger, or browser
const res = await fetch(`${BASE}/search?` + new URLSearchParams({
  q: issue.summary, states: "Wisconsin", semantic: "1", page_size: "5",
}));
const { total, results } = await res.json();
```

## How Station Historian uses it

The Forge app does not harvest anything itself. Forge Remote functions and a weekly scheduled trigger call this API, turn results into "memory cards" (year, station, title, description, snippet, catalog link, thumbnail) and write them to the Teamwork Graph through `graph:connector`. Jira and Confluence panels (`jira:issuePanel`, `confluence:macro`) show "From the archive" results for the issue or page topic; a Rovo agent uses the same endpoints as tools (`search_archive`, `ask_archive`); the Anniversary Engine asks for records from 10, 25 or 50 years ago; Then and Now pairs a Milwaukee Legistar file with archive coverage of the same topic.

Each Forge install is configured with one station key (`app.stationKey` in Forge environment variables). Its panels and tools then call `/stations/{key}/search`, `/stations/{key}/timeline` and `/stations/{key}/ask`, so a WPR newsroom sees WPR's history and a PBS Wisconsin producer sees WPT's, both from the same snapshot. The station key is also stamped on every memory card so the Teamwork Graph can answer "what did *we* air about this" as well as "what did public media air about this".

## Repository layout

| Path | What |
| --- | --- |
| `explorer/` | Production app: Express + tRPC API (`server/`), React UI (`client/`), Drizzle schema and migrations (`drizzle/`), import and embedding scripts (`scripts/`) |
| `harvest/` | `harvest.py` (OAI-PMH to normalized `records.jsonl`), `harvest_raw.py` (raw MODS for enrichment), `enrich_mods.py` (genres, series, collections), `fetch_transcripts.py` (public S3 transcripts) |
| `python-reference/` | First, simpler edition: FastAPI + SQLite FTS5 over the snapshot, with its own PRD. Good for reading the design without the full app; it predates transcript and semantic search |

Harvest scripts write to `$AAPB_DIR` (default `harvest/data`). Each is restartable: `harvest.py` resumes from a saved paging token, `harvest_raw.py` skips records already saved, and `fetch_transcripts.py` skips ids already fetched.

## Run it yourself

Requirements: Node.js 20+, pnpm, Python 3.10+ for the harvesters, a MySQL 8-compatible database (MySQL, MariaDB, TiDB), and about 4 GB RAM for importing and embedding.

```bash
# 1. Harvest (3-4 hours for the full feed, run in tmux or screen)
export AAPB_DIR=$PWD/harvest/data
python3 harvest/harvest.py            # records.jsonl
python3 harvest/harvest_raw.py        # raw/mods.jsonl.gz (needed for genres/series)
python3 harvest/enrich_mods.py        # records.enriched.jsonl
python3 harvest/fetch_transcripts.py  # transcripts.jsonl.gz (12 workers; more get 403s)

# 2. Database
cd explorer
echo 'DATABASE_URL=mysql://user:pass@localhost:3306/aapb' > .env
pnpm install
node scripts/migrate.mjs                                # applies drizzle/*.sql one statement at a time
pnpm tsx scripts/import-aapb.ts "$AAPB_DIR/records.enriched.jsonl"
pnpm tsx scripts/embed-records.ts                       # incremental via sha256; ~5 min per 100k records
pnpm tsx scripts/import-transcripts.ts                  # fills archive_transcripts

# 3. Serve
pnpm build && pnpm start        # http://localhost:3000, API at /api/v1
```

Notes from production:

- TiDB has no `FULLTEXT` indexes and a 255-byte limit on `BINARY`, so matching is done with `REGEXP` and vectors are stored as base64 `TEXT`. On plain MySQL 8 you can switch to `FULLTEXT` and `BLOB`; on Postgres to `tsvector` and `pgvector`.
- `drizzle-kit migrate` wraps DDL in a transaction, which TiDB rejects; `scripts/migrate.mjs` applies each statement separately.
- Import the full feed in one pass (the importer runs in one transaction). If `max_allowed_packet` is small, raise it.
- Ask mode needs an OpenAI-compatible chat endpoint via `MANUS_API_URL` and `MANUS_API_KEY` (the bundled `server/_core/llm.ts` client).
- The bundled model lives in `server/model/all-MiniLM-L6-v2` (config, tokenizer, `onnx/model_quantized.onnx`, from `Xenova/all-MiniLM-L6-v2` on Hugging Face). No model download at runtime.

### Hosting: managed host, a VPS, or Neon

| Option | Fit | Work |
| --- | --- | --- |
| **Managed host (current)** | Best for the demo: always on, HTTPS, shared database, published URL | None; keep the site public so Forge can reach it |
| **Own VPS** | Fine for a Forge Remote backend; needs 2-4 GB RAM (transcripts take ~2.5 GB) | TLS and reverse proxy, process manager, backups, monitoring; Forge Remote functions must be able to reach it |
| **Neon (Postgres)** | Gives real full-text search (`tsvector`) and `pgvector`, better multi-instance scaling | Port the Drizzle schema and dialect; rewrite `REGEXP` matching and the token scan as `tsquery`; move base64 vectors to `pgvector`; re-import everything |

For Codegeist, the recommendation is to stay on the managed host and keep the API public so the Forge app can call it from Forge Remote or a webtrigger. Neon becomes worth it once more than one server instance or real ranked full-text search is needed; the migration is a few days of work, not a rewrite.

## Data, ethics and limits

- **Metadata and thumbnails only.** No audio or video is served or hosted. Records link to their AAPB catalog page.
- **Transcripts are searchable, not downloadable.** The API returns short snippets in search results and a character count and excerpt on record pages. The full text stays in the database for matching.
- Metadata comes from AAPB's public feed; credit AAPB, WGBH and the Library of Congress, and the producing station.
- The snapshot is refreshed by re-running the harvesters; AAPB updates records continuously. The OAI feed sometimes returns HTTP 500 mid-pagination; the harvesters restart and resume.
- Ask mode answers only from retrieved snippets and metadata, and returns the records it used so every claim can be checked.

## Credits

Harvesting design based on [WGBH-MLA/AAPB2](https://github.com/WGBH-MLA/AAPB2) (catalog search, transcript file locations). Embeddings: `sentence-transformers/all-MiniLM-L6-v2` via `@huggingface/transformers`.
