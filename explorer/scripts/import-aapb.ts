/**
 * Import an AAPB harvest snapshot (records.jsonl from harvest.py) into the
 * managed MySQL database.
 *
 *   pnpm tsx scripts/import-aapb.ts <path/to/records.jsonl>
 *   (default: ../aapb_harvest/records.jsonl, or $AAPB_RECORDS)
 *
 * The archive_* tables are replaced in one transaction; the users table is untouched.
 * Re-running with a newer snapshot replaces the data with the latest version.
 */
import "dotenv/config";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import mysql from "mysql2/promise";

const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware",
  "District of Columbia", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa",
  "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota",
  "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey",
  "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon",
  "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah",
  "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming",
];
const STATE_CODES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
  LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
  VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
const STATE_LOOKUP: Record<string, string> = {};
for (const s of US_STATES) STATE_LOOKUP[s.toLowerCase()] = s;
for (const [k, v] of Object.entries(STATE_CODES)) STATE_LOOKUP[k.toLowerCase()] = v;

type RawRecord = {
  identifier?: string;
  datestamp?: string;
  title?: string;
  displayTitle?: string;
  titleParts?: string[];
  date?: string;
  media_type?: string;
  description?: string;
  subjects?: string[];
  stations?: string[];
  people?: string[];
  holding_institution?: string;
  catalog_url?: string;
  thumbnail_url?: string;
  genres?: string[];
  collections?: string[];
  series?: string[];
  programs?: string[];
};

export type NormalizedRecord = {
  id: string;
  datestamp: string;
  title: string;
  description: string;
  date: string;
  year: number | null;
  mediaType: string;
  assetType: string;
  catalogUrl: string;
  thumbnailUrl: string;
  holdingInstitution: string;
  topics: string[];
  people: string[];
  producingOrgs: string[];
  contributingOrgs: string[];
  states: string[];
  genres: string[];
  collections: string[];
  series: string[];
  programs: string[];
  titleParts: string[];
};

const list = (v?: string[] | string): string[] => {
  if (!v) return [];
  const arr = Array.isArray(v) ? v : String(v).split(";");
  return Array.from(new Set(arr.map(s => String(s).trim()).filter(Boolean)));
};

export function normalizeId(identifier: string): string {
  return identifier.trim().replace(/_/g, "-");
}

export function deriveStates(tags: string[]): string[] {
  const found = new Set<string>();
  for (const raw of tags) {
    const candidates = [raw.trim(), ...(raw.includes(",") ? [raw.trim().split(",").pop()!.trim()] : [])];
    for (const c of candidates) {
      const state = STATE_LOOKUP[c.toLowerCase()];
      if (state) found.add(state);
    }
  }
  return Array.from(found);
}

/** Child tables key on (recordId, value[, role]); AAPB lists repeat names, so dedupe at column width. */
function uniq(values: string[]): string[] {
  return Array.from(new Set(values.map(v => v.trim().slice(0, 500)).filter(Boolean)));
}

export function normalizeRecord(rec: RawRecord): NormalizedRecord | null {
  const identifier = (rec.identifier ?? "").trim();
  if (!identifier) return null;
  const topics = uniq(list(rec.subjects));
  const stations = uniq(list(rec.stations));
  const holding = (rec.holding_institution ?? "").trim();
  const rawMedia = (rec.media_type ?? "").trim();
  const mediaType =
    { "moving image": "Moving Image", "sound recording": "Sound" }[rawMedia.toLowerCase()] ?? rawMedia;
  const date = (rec.date ?? "").trim();
  const yearMatch = date.match(/^(\d{4})/);
  return {
    id: normalizeId(identifier),
    datestamp: rec.datestamp ?? "",
    title: ((rec.displayTitle ?? "").trim() || (rec.title ?? "").trim()),
    description: (rec.description ?? "").trim(),
    date,
    year: yearMatch ? Number(yearMatch[1]) : null,
    mediaType,
    assetType: mediaType,
    catalogUrl: (rec.catalog_url ?? "").trim(),
    thumbnailUrl: (rec.thumbnail_url ?? "").trim(),
    holdingInstitution: holding,
    topics,
    people: uniq(list(rec.people)),
    producingOrgs: stations,
    contributingOrgs: holding ? uniq([holding]) : [],
    states: uniq(deriveStates(topics)),
    genres: uniq(list(rec.genres)),
    collections: uniq(list(rec.collections)),
    series: uniq(list(rec.series)),
    programs: uniq(list(rec.programs)),
    titleParts: uniq(list(rec.titleParts)),
  };
}

async function readRecords(path: string): Promise<NormalizedRecord[]> {
  const byId = new Map<string, NormalizedRecord>();
  let lines = 0;
  const rl = createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    lines++;
    let raw: RawRecord;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const rec = normalizeRecord(raw);
    if (!rec) continue;
    const existing = byId.get(rec.id);
    if (!existing || rec.datestamp >= existing.datestamp) byId.set(rec.id, rec);
  }
  console.log(`Parsed ${lines} lines, ${byId.size} unique records`);
  return Array.from(byId.values());
}

async function chunkedInsert(
  conn: mysql.PoolConnection,
  label: string,
  sql: string,
  rows: unknown[][],
  size = 500
): Promise<void> {
  // Safety net for table primary keys: drop exact duplicate rows before batching.
  if (rows.length && rows[0].length <= 3 && !sql.startsWith("INSERT INTO archive_records")) {
    const seen = new Set<string>();
    rows = rows.filter(row => {
      const k = JSON.stringify(row);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  let i = 0;
  let inserts = 0;
  while (i < rows.length) {
    const n = Math.min(size, rows.length - i);
    const batch = rows.slice(i, i + n);
    await conn.query("SAVEPOINT batch");
    try {
      await conn.query(sql, [batch]);
      await conn.query("RELEASE SAVEPOINT batch");
      inserts++;
    } catch (error) {
      const err = error as { errno?: number; sqlMessage?: string };
      // TiDB cancels a statement that exceeds its per-query memory quota (8175 / 8004);
      // half the batch and retry, down to single rows.
      const tooBig = err.errno === 8175 || /memory limit|max-execution-time|8004/i.test(err.sqlMessage ?? "");
      if (!tooBig || n === 1) throw error;
      await conn.query("ROLLBACK TO SAVEPOINT batch");
      size = Math.max(1, Math.floor(n / 2));
      continue;
    }
    i += n;
  }
  console.log(`  ${label}: ${rows.length} rows in ${inserts} inserts (batch ${size})`);
}

async function ensureFulltextIndex(conn: mysql.PoolConnection): Promise<void> {
  const [rows] = await conn.query(
    "SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'archive_records' AND INDEX_NAME = 'ft_records_title_search'"
  );
  const n = Number((rows as { n: number }[])[0].n);
  if (n === 0) {
    await conn.query("ALTER TABLE archive_records ADD FULLTEXT ft_records_title_search (title, searchText)");
    console.log("  added FULLTEXT index on title + searchText");
  }
}

async function main() {
  const path = process.argv[2] || process.env.AAPB_RECORDS || "../aapb_harvest/records.jsonl";
  const uri = process.env.DATABASE_URL;
  if (!uri) throw new Error("DATABASE_URL is not set");
  const started = Date.now();
  const records = await readRecords(path);

  const pool = mysql.createPool({ uri, connectionLimit: 4, maxIdle: 1, idleTimeout: 30_000 });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    try {
      await conn.query("SET SESSION tidb_mem_quota_query = 4294967296");
      console.log("  raised tidb_mem_quota_query to 4 GiB for this session");
    } catch {
      console.log("  tidb_mem_quota_query not changeable; using smaller batches");
    }
    await conn.query("DELETE FROM archive_topics");
    await conn.query("DELETE FROM archive_people");
    await conn.query("DELETE FROM archive_orgs");
    await conn.query("DELETE FROM archive_states");
    await conn.query("DELETE FROM archive_tags");
    await conn.query("DELETE FROM archive_records");

    await chunkedInsert(
      conn,
      "records",
      `INSERT INTO archive_records (id, datestamp, title, description, searchText, searchLower, titleLower, date, year, mediaType, assetType, catalogUrl, thumbnailUrl, holdingInstitution, source)
       VALUES ?`,
      records.map(r => {
        const searchText = [r.title, ...r.titleParts, r.description, r.holdingInstitution, ...r.topics, ...r.people, ...r.producingOrgs, ...r.contributingOrgs, ...r.genres, ...r.collections, ...r.series, ...r.programs].join(" \n ");
        return [
        r.id,
        r.datestamp,
        r.title.slice(0, 500),
        r.description,
        searchText,
        searchText.toLowerCase(),
        r.title.slice(0, 500).toLowerCase(),
        r.date.slice(0, 60),
        r.year,
        r.mediaType,
        r.assetType,
        r.catalogUrl.slice(0, 1000),
        r.thumbnailUrl.slice(0, 1000),
        r.holdingInstitution.slice(0, 500),
        "aapb_oai",
      ];
      }),
      150
    );
    await chunkedInsert(conn, "topics", "INSERT INTO archive_topics (recordId, topic) VALUES ?",
      records.flatMap(r => r.topics.map(t => [r.id, t.slice(0, 500)])), 200);
    await chunkedInsert(conn, "people", "INSERT INTO archive_people (recordId, person) VALUES ?",
      records.flatMap(r => r.people.map(p => [r.id, p.slice(0, 500)])), 200);
    await chunkedInsert(conn, "orgs", "INSERT INTO archive_orgs (recordId, org, role) VALUES ?",
      records.flatMap(r => [
        ...r.producingOrgs.map(o => [r.id, o.slice(0, 500), "producing"]),
        ...r.contributingOrgs.map(o => [r.id, o.slice(0, 500), "contributing"]),
      ]), 200);
    await chunkedInsert(conn, "states", "INSERT INTO archive_states (recordId, state) VALUES ?",
      records.flatMap(r => r.states.map(s => [r.id, s])), 200);
    await chunkedInsert(conn, "tags", "INSERT IGNORE INTO archive_tags (recordId, kind, value) VALUES ?",
      records.flatMap(r => [
        ...r.genres.map(v => [r.id, "genre", v.slice(0, 500)]),
        ...r.collections.map(v => [r.id, "collection", v.slice(0, 500)]),
        ...r.series.map(v => [r.id, "series", v.slice(0, 500)]),
      ]), 200);

    await conn.query(
      "INSERT INTO archive_meta (`key`, `value`) VALUES ('lastImport', ?), ('recordCount', ?), ('sourceFile', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)",
      [new Date().toISOString(), String(records.length), path]
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  }
  const idxConn = await pool.getConnection();
  try {
    await ensureFulltextIndex(idxConn);
  } catch (error) {
    console.log(`  FULLTEXT index not supported by this engine (${(error as Error).message}); search uses REGEXP matching`);
  }
  idxConn.release();
  conn.release();
  await pool.end();
  console.log(`Import finished in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

const isMain = process.argv[1]?.includes("import-aapb") ?? false;
if (isMain) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
