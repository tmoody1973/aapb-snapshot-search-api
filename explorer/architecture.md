# Architecture: AAPB Archive Explorer

## Stack

React 19 + Tailwind 4 + wouter on the client; Express + tRPC + Drizzle on the server; managed MySQL database. A public REST API (`/api/v1/*`) lives next to tRPC so the Station Historian Forge Remote service and other clients can call it without the tRPC client. The dev and published site share one database.

## Data flow

1. `harvest.py` (in the AAPB Snapshot Search API repo) harvests the AAPB OAI-PMH feed to `records.jsonl`.
2. `scripts/import-aapb.ts` normalizes each record (id, year, media type, US states from place tags), deduplicates by identifier keeping the newest datestamp, and replaces the archive tables in one transaction.
3. The server queries `archive_records` with MySQL FULLTEXT (`title`, `searchText`) in boolean mode with token prefixes, and facet tables `archive_topics`, `archive_people`, `archive_orgs`, `archive_states` for filters and counts.
4. `server/archive.ts` holds all query logic; `server/routers.ts` (tRPC `archive.*`) and `server/archiveApi.ts` (REST `/api/v1/*`) both call it.

## Tables

| Table | Purpose |
| --- | --- |
| `archive_records` | One row per AAPB identifier; FULLTEXT index on title + searchText |
| `archive_topics`, `archive_people`, `archive_orgs`, `archive_states` | Facet values per record |
| `archive_meta` | Import timestamp and snapshot stats |
| `users` | Starter auth table, untouched |

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Collection overview, stats, search entry, featured Milwaukee/Wisconsin records |
| `/search` | Query params drive search; sidebar facets, sort, pagination |
| `/record/:id` | Full metadata, catalog link, chips, related records |
| `/api` | Public API documentation with live examples |

## Design: Broadcast Ledger

Alternatives considered: Tape Deck (charcoal, amber VU accents, mono metadata) p=0.07; Cold Archive (steel blue, editorial whitespace) p=0.05. Chosen: Broadcast Ledger.

- **Design movement:** mid-century printed public-radio program guide, two-ink letterpress.
- **Core principles:** reading first; metadata as typographic ledger; warmth over chrome; one rust accent earns attention.
- **Color philosophy:** warm cream paper (#F7F2E7) as the page, deep ink navy (#1F3A5F) for text and rules, rust (#C8553D) reserved for actions, active filters and the signature color. Hairline navy rules evoke ledger columns.
- **Layout paradigm:** left-weighted editorial columns with a persistent hairline "ledger" sidebar on search; record pages use an asymmetric two-column spread rather than centered cards.
- **Signature elements:** the two-reel mark; dotted tape leader lines separating sections; index-card labels (small caps) for metadata keys.
- **Interaction philosophy:** filters behave like turning pages of an index: immediate, visible counts, removable chips.
- **Animation:** 150–200 ms fades and 2 px lifts only; no bouncing. Facet counts update without layout jumps.
- **Typography:** Source Serif 4 for headlines and record titles; Public Sans for body, labels, and metadata; uppercase small-caps letterspaced labels for keys.
- **Brand essence:** the ledger of public broadcasting, for anyone curious about what was said and when. Words: archival, warm, plainspoken.
- **Brand voice:** direct, curious. Examples: "Search sixty years of public broadcasting." "What was Milwaukee talking about in 1974?"
- **Wordmark & logo:** two overlapping reel circles in navy and rust beside "Archive Explorer" set in Source Serif 4 semibold.
- **Signature color:** rust #C8553D.

## Public API (implemented)

`server/archiveApi.ts` mounts `/api/v1/{health,stats,search,records/:id,featured}` in `server/_core/index.ts` with `Access-Control-Allow-Origin: *` and short public cache headers. Query parsing lives in `server/archiveParams.ts` (shared with tests): repeated params (`?states=A&states=B`), comma lists for states/media/topics, but station names are never comma-split because they contain commas ("KPFA (Radio station : Berkeley, Calif.)"). Errors use `{error:{status,code,message}}` with real HTTP status. The web app uses tRPC (`server/archiveRouter.ts` → `server/archive.ts`), which shares the same search engine; `/search` keeps state in the URL (q, states, producingOrgs, mediaTypes, topics, yearFrom, yearTo, sort, page).
