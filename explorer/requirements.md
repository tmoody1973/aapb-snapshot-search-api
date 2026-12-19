# Requirements: AAPB Archive Explorer

Product: a permanent public website that lets anyone search and filter a harvested snapshot of the American Archive of Public Broadcasting (AAPB) Online Reading Room metadata, plus a documented JSON API used by the Station Historian Forge app.

## Core requirements

1. Search: keyword search across titles, descriptions, topics, people, and producing stations. Token-prefix matching so "milw" finds Milwaukee, without substring false positives ("rent" must not match "current").
2. Filters: state, producing organization, contributing organization, media type, asset type, topic, and year range. Each filter value is multi-select with OR within a field and AND across fields.
3. Facets: live counts for states, organizations, media type, decade/year, and topics. A facet's counts ignore its own field's filter, as in Solr.
4. Results: list with thumbnail, title, date, station, media type, and a matched-term snippet; sorting by relevance, newest, or oldest; pagination.
5. Record page: full metadata, thumbnail, link to the original AAPB catalog page, topic/people/station chips that link back to filtered search, and related records that share topics.
6. Home: collection statistics (records, year span, media mix, stations, states), featured Milwaukee and Wisconsin records, top stations and states.
7. Public JSON API (`/api/v1/...`): health, stats, search with filters and facets, single record with related records, facet values. CORS open. AAPB-style 404 JSON for unknown ids.
8. Data: imported from the harvested `records.jsonl` by a rerunnable script; re-running replaces archive data with the latest snapshot. The `users` table and auth flow are untouched.

## Constraints

- Metadata and AAPB thumbnails only; no copyrighted audio or video is served.
- Managed MySQL database; dev and published site share it.
- No login needed for any page or API endpoint.
