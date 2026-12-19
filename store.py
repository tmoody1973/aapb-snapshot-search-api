"""AAPB snapshot search store.

Loads MemoryCard JSONL (one record per line, as written by harvest.py) into a
SQLite database with an FTS5 full-text index and a facet table, and answers
searches with the same field vocabulary AAPB uses in its Solr index
(solr_conf/schema.xml in WGBH-MLA/AAPB2).

Usage:
    python3 store.py --records ../aapb_harvest/records.jsonl --db snapshot.db
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import time
from typing import Any, Iterable

US_STATES = [
    "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado",
    "Connecticut", "Delaware", "District of Columbia", "Florida", "Georgia",
    "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky",
    "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota",
    "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire",
    "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota",
    "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island",
    "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont",
    "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming",
]
US_STATE_CODES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas",
    "CA": "California", "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware",
    "DC": "District of Columbia", "FL": "Florida", "GA": "Georgia", "HI": "Hawaii",
    "ID": "Idaho", "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas",
    "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine", "MD": "Maryland",
    "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota", "MS": "Mississippi",
    "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada",
    "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
    "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma",
    "OR": "Oregon", "PA": "Pennsylvania", "RI": "Rhode Island",
    "SC": "South Carolina", "SD": "South Dakota", "TN": "Tennessee", "TX": "Texas",
    "UT": "Utah", "VT": "Vermont", "VA": "Virginia", "WA": "Washington",
    "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming",
}
_STATE_LOOKUP = {s.lower(): s for s in US_STATES}
_STATE_LOOKUP.update({k.lower(): v for k, v in US_STATE_CODES.items()})

FACET_FIELDS = [
    "topics",
    "states",
    "producing_organizations",
    "contributing_organizations",
    "media_type",
    "asset_type",
    "genres",
    "year",
    "access_types",
]

# Fields accepted as filters by the friendly API.
FILTER_FIELDS = set(FACET_FIELDS) | {"year_min", "year_max"}

SOLR_DOC_FIELDS = [
    "id", "identifier", "datestamp", "title", "description", "date", "year",
    "media_type", "asset_type", "format", "topics", "genres", "states",
    "producing_organizations", "contributing_organizations", "access_types",
    "catalog_url", "thumbnail_url",
]

SCHEMA = """
CREATE TABLE cards(
  rowid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  datestamp TEXT,
  title TEXT,
  description TEXT,
  date TEXT,
  year TEXT,
  media_type TEXT,
  asset_type TEXT,
  format TEXT,
  catalog_url TEXT,
  thumbnail_url TEXT,
  holding_institution TEXT,
  source TEXT,
  topics TEXT,        -- JSON array
  people TEXT,        -- JSON array
  producing_organizations TEXT, -- JSON array
  states TEXT,        -- JSON array
  genres TEXT,        -- JSON array
  access_types TEXT   -- JSON array
);
CREATE VIRTUAL TABLE cards_fts USING fts5(
  title, description, topics, people, producing_organizations,
  content='cards', content_rowid='rowid',
  tokenize='porter unicode61 remove_diacritics 2'
);
CREATE TABLE facets(
  field TEXT NOT NULL,
  value TEXT NOT NULL,
  value_lower TEXT NOT NULL,
  card_id TEXT NOT NULL,
  PRIMARY KEY(field, value_lower, card_id)
);
CREATE INDEX facets_field_lower ON facets(field, value_lower);
CREATE INDEX facets_card ON facets(card_id);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
"""


# --------------------------------------------------------------------------
# Loading
# --------------------------------------------------------------------------

def _as_list(value: Any) -> list[str]:
    if not value:
        return []
    if isinstance(value, str):
        return [v.strip() for v in value.split(";") if v.strip()]
    return [str(v).strip() for v in value if str(v).strip()]


def derive_states(places_and_topics: Iterable[str]) -> list[str]:
    """Return US state names found in place tags like 'Houston, Texas'."""
    found: list[str] = []
    for raw in places_and_topics:
        tag = raw.strip()
        if not tag:
            continue
        candidates = [tag]
        if "," in tag:
            candidates.append(tag.rsplit(",", 1)[1].strip())
        for cand in candidates:
            state = _STATE_LOOKUP.get(cand.lower())
            if state and state not in found:
                found.append(state)
    return found


def derive_asset_type(media_type: str) -> str:
    mt = (media_type or "").lower()
    if mt.startswith("sound") or "audio" in mt:
        return "Sound"
    if mt.startswith("moving") or "video" in mt:
        return "Moving Image"
    return media_type or ""


def normalize_id(identifier: str) -> str:
    """AAPB ids appear with both '-' and '_' after the 'cpb-aacip' prefix."""
    return (identifier or "").strip().replace("_", "-")


def record_to_card(rec: dict[str, Any]) -> dict[str, Any]:
    topics = _as_list(rec.get("subjects"))
    states = _as_list(rec.get("states")) or derive_states(topics)
    date = (rec.get("date") or "").strip()
    year = date[:4] if re.match(r"^\d{4}", date) else None
    media_type = (rec.get("media_type") or "").strip()
    media_type = {"moving image": "Moving Image", "sound recording": "Sound"}.get(media_type.lower(), media_type)
    identifier = (rec.get("identifier") or "").strip()
    return {
        "id": normalize_id(identifier),
        "datestamp": rec.get("datestamp") or "",
        "title": (rec.get("title") or "").strip(),
        "description": (rec.get("description") or "").strip(),
        "date": date,
        "year": year,
        "media_type": media_type,
        "asset_type": derive_asset_type(media_type),
        "format": (rec.get("format") or "").strip(),
        "catalog_url": (rec.get("catalog_url") or "").strip(),
        "thumbnail_url": (rec.get("thumbnail_url") or "").strip(),
        "holding_institution": (rec.get("holding_institution") or "").strip(),
        "source": rec.get("source") or "aapb_oai",
        "topics": topics,
        "people": _as_list(rec.get("people")),
        "producing_organizations": _as_list(rec.get("stations"))
        or _as_list(rec.get("producing_organizations")),
        "states": states,
        "genres": _as_list(rec.get("genres")),
        "access_types": _as_list(rec.get("access_types")) or ["online"],
    }


def _facet_values(card: dict[str, Any]) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for field in FACET_FIELDS:
        values = card.get(field)
        if values is None:
            continue
        if isinstance(values, str):
            values = [values] if values else []
        for v in dict.fromkeys(values):  # de-duplicate, keep order
            if v:
                out.append((field, v))
    if card.get("holding_institution"):
        out.append(("contributing_organizations", card["holding_institution"]))
    return out


def load(records_path: str, db_path: str, log_every: int = 5000) -> dict[str, int]:
    """Build the database from JSONL. Writes to a temp file, then swaps it in."""
    tmp_path = db_path + ".tmp"
    if os.path.exists(tmp_path):
        os.remove(tmp_path)
    conn = sqlite3.connect(tmp_path)
    conn.executescript(SCHEMA)

    stats = {"lines": 0, "cards": 0, "duplicates": 0}
    seen: dict[str, int] = {}
    cards: list[dict[str, Any]] = []
    started = time.time()
    with open(records_path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            stats["lines"] += 1
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            card = record_to_card(rec)
            if not card["id"]:
                continue
            if card["id"] in seen:
                stats["duplicates"] += 1
                idx = seen[card["id"]]
                # keep the record with the newer OAI datestamp
                if card["datestamp"] >= cards[idx]["datestamp"]:
                    cards[idx] = card
                continue
            seen[card["id"]] = len(cards)
            cards.append(card)
            if len(cards) % log_every == 0:
                print(f"  parsed {len(cards)} cards ({time.time() - started:.1f}s)")

    def j(v: Any) -> str:
        return json.dumps(v, ensure_ascii=False)

    conn.executemany(
        """INSERT INTO cards(id, datestamp, title, description, date, year,
             media_type, asset_type, format, catalog_url, thumbnail_url,
             holding_institution, source, topics, people,
             producing_organizations, states, genres, access_types)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        [
            (c["id"], c["datestamp"], c["title"], c["description"], c["date"],
             c["year"], c["media_type"], c["asset_type"], c["format"],
             c["catalog_url"], c["thumbnail_url"], c["holding_institution"],
             c["source"], j(c["topics"]), j(c["people"]),
             j(c["producing_organizations"]), j(c["states"]), j(c["genres"]),
             j(c["access_types"]))
            for c in cards
        ],
    )
    facet_rows = [
        (field, value, value.lower(), card["id"])
        for card in cards
        for field, value in _facet_values(card)
    ]
    conn.executemany(
        "INSERT OR IGNORE INTO facets(field, value, value_lower, card_id) VALUES(?,?,?,?)",
        facet_rows,
    )
    conn.execute("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
    conn.executemany(
        "INSERT INTO meta(key, value) VALUES(?,?)",
        [
            ("built_at", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())),
            ("records_path", os.path.abspath(records_path)),
            ("record_count", str(len(cards))),
            ("facet_rows", str(len(facet_rows))),
        ],
    )
    conn.commit()
    conn.close()
    os.replace(tmp_path, db_path)
    stats["cards"] = len(cards)
    stats["facet_rows"] = len(facet_rows)
    stats["seconds"] = round(time.time() - started, 1)
    return stats


# --------------------------------------------------------------------------
# Search
# --------------------------------------------------------------------------

def connect(db_path: str) -> sqlite3.Connection:
    if not os.path.exists(db_path):
        raise FileNotFoundError(f"snapshot database not found: {db_path}")
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def build_fts_query(q: str, prefix: bool = False) -> str | None:
    """Turn user input into a safe FTS5 query: every term quoted, joined with AND.

    With prefix=False each term must match a token exactly (after stemming).
    With prefix=True each term is also allowed to match token prefixes, which
    is only used as a fallback when the exact search finds nothing.
    """
    terms = re.findall(r"[\w\u00C0-\uFFFF][\w\u00C0-\uFFFF\-\.]*", q or "")
    if not terms:
        return None
    star = "*" if prefix else ""
    return " AND ".join(f'"{t}"{star}' for t in terms)


def _row_to_doc(row: sqlite3.Row) -> dict[str, Any]:
    doc = dict(row)
    for field in ("topics", "people", "producing_organizations", "states",
                  "genres", "access_types"):
        doc[field] = json.loads(doc.get(field) or "[]")
    if not doc.get("holding_institution"):
        doc["holding_institution"] = None
    return doc


def _where_clause(filters: dict[str, list[str]], exclude: str | tuple[str, ...] | None,
                  fts_q: str | None) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if fts_q:
        clauses.append("c.rowid IN (SELECT rowid FROM cards_fts WHERE cards_fts MATCH ?)")
        params.append(fts_q)
    excluded = () if not exclude else ((exclude,) if isinstance(exclude, str) else exclude)
    for field, values in filters.items():
        values = [v for v in (values or []) if v != ""]
        if field in excluded or not values:
            continue
        if field in ("year_min", "year_max"):
            op = ">=" if field == "year_min" else "<="
            clauses.append(f"c.year != '' AND c.year IS NOT NULL AND c.year {op} ?")
            params.append(values[0])
            continue
        placeholders = ",".join("?" for _ in values)
        clauses.append(
            f"c.id IN (SELECT card_id FROM facets WHERE field=? "
            f"AND value_lower IN ({placeholders}))"
        )
        params.append(field)
        params.extend(v.lower() for v in values)
    return ("WHERE " + " AND ".join(clauses)) if clauses else "", params


def search(
    conn: sqlite3.Connection,
    q: str = "",
    filters: dict[str, list[str]] | None = None,
    rows: int = 10,
    start: int = 0,
    facet_fields: list[str] | None = None,
    facet_limit: int = 20,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    filters = {k: v for k, v in (filters or {}).items() if k in FILTER_FIELDS}
    rows = max(0, min(int(rows), 100))
    start = max(0, int(start))
    fts_q = build_fts_query(q)
    if fts_q and not conn.execute(
        "SELECT 1 FROM cards_fts WHERE cards_fts MATCH ? LIMIT 1", (fts_q,)
    ).fetchone():
        fts_q = build_fts_query(q, prefix=True)  # nothing matched exactly; try prefixes

    if fts_q:
        filter_where, filter_params = _where_clause(filters, None, None)
        where = "WHERE cards_fts MATCH ?"
        if filter_where:
            where += " AND " + filter_where[len("WHERE "):]
        params = [fts_q] + filter_params
        sql = f"""
          SELECT c.*, bm25(cards_fts, 8.0, 1.0, 4.0, 3.0, 2.0) AS rank
          FROM cards c JOIN cards_fts ON cards_fts.rowid = c.rowid
          {where}
          ORDER BY rank ASC, c.year DESC
          LIMIT ? OFFSET ?
        """
    else:
        where, params = _where_clause(filters, None, None)
        sql = f"""
          SELECT c.* FROM cards c {where}
          ORDER BY (c.year IS NULL OR c.year = ''), c.year DESC, c.title
          LIMIT ? OFFSET ?
        """
    docs = [_row_to_doc(r) for r in conn.execute(sql, params + [rows, start])]

    count_where, count_params = _where_clause(filters, None, fts_q)
    total = conn.execute(
        f"SELECT COUNT(*) FROM cards c {count_where}", count_params
    ).fetchone()[0]

    facets: dict[str, list[dict[str, Any]]] = {}
    for field in facet_fields or []:
        if field not in FACET_FIELDS:
            continue
        f_exclude: tuple[str, ...] = (field,) + (("year_min", "year_max") if field == "year" else ())
        f_where, f_params = _where_clause(filters, exclude=f_exclude, fts_q=fts_q)
        facet_sql = f"""
          WITH base AS MATERIALIZED (SELECT c.id FROM cards c {f_where})
          SELECT f.value AS value, COUNT(*) AS n
          FROM facets f JOIN base b ON b.id = f.card_id
          WHERE f.field = ?
          GROUP BY f.value_lower
          ORDER BY n DESC, value ASC
          LIMIT ?
        """
        facets[field] = [
            {"value": r["value"], "count": r["n"]}
            for r in conn.execute(facet_sql, f_params + [field, facet_limit])
        ]

    return {
        "q": q,
        "filters": filters,
        "total": total,
        "start": start,
        "rows": len(docs),
        "results": docs,
        "facets": facets,
        "qtime_ms": round((time.perf_counter() - t0) * 1000, 2),
    }


def get_record(conn: sqlite3.Connection, identifier: str) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT * FROM cards WHERE id = ?", (normalize_id(identifier),)
    ).fetchone()
    return _row_to_doc(row) if row else None


def to_solr_doc(doc: dict[str, Any], fl: list[str] | None = None) -> dict[str, Any]:
    """Map an internal doc onto AAPB's Solr field names."""
    out: dict[str, Any] = {}
    doc = {**doc, "identifier": doc.get("identifier") or doc.get("id")}
    for field in SOLR_DOC_FIELDS:
        if fl and field not in fl:
            continue
        value = doc.get(field)
        if field in ("catalog_url", "thumbnail_url", "format") and not value:
            continue
        out[field] = value
    return out


def db_info(conn: sqlite3.Connection) -> dict[str, Any]:
    meta = {r["key"]: r["value"] for r in conn.execute("SELECT * FROM meta")}
    return meta


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--records", default="../aapb_harvest/records.jsonl")
    ap.add_argument("--db", default="snapshot.db")
    args = ap.parse_args()
    stats = load(args.records, args.db)
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
