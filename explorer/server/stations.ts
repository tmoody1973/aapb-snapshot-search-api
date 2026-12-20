import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";
import { curatedByKey, curatedForOrg, CURATED_STATIONS, stationKeyForOrg, type CuratedStation } from "../shared/stations";
import type { FacetValue } from "../shared/archiveTypes";

/**
 * Station directory over archive_orgs.
 *
 * Every org name in the snapshot maps to one station key: a curated key for the
 * Wisconsin stations we know have many name variants (shared/stations.ts), or a
 * slug of the name itself. The org table changes only on import, so the mapping
 * is cached for 10 minutes.
 */

export type Station = {
  key: string;
  name: string;
  state: string | null;
  /** Every org name in the snapshot that belongs to this station. */
  orgNames: string[];
  recordCount: number;
  curated: boolean;
  homepage?: string;
  note?: string;
};

type OrgRow = { org: string; role: string; n: number; state: string | null };


/** mysql2 execute returns [rows, fields]; rowsOf tolerates either shape. */
function rowsOf(result: unknown): Record<string, unknown>[] {
  const r = result as [Record<string, unknown>[], unknown] | Record<string, unknown>[];
  return Array.isArray(r[0]) ? (r[0] as Record<string, unknown>[]) : (r as Record<string, unknown>[]);
}

let cache: { at: number; rows: OrgRow[]; byKey: Map<string, Station> } | null = null;
const CACHE_MS = 10 * 60 * 1000;

async function orgRows(): Promise<OrgRow[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const db = await getDb();
  if (!db) return [];
  const rows = rowsOf(await db.execute(sql`
    SELECT o.org AS org, o.role AS role, COUNT(*) AS n,
           (SELECT s.state FROM archive_states s JOIN archive_orgs o2 ON o2.recordId = s.recordId
             WHERE o2.org = o.org GROUP BY s.state ORDER BY COUNT(*) DESC LIMIT 1) AS state
    FROM archive_orgs o
    GROUP BY o.org, o.role`)) as unknown as OrgRow[];
  const byKey = new Map<string, Station>();
  for (const row of rows) {
    const curated: CuratedStation | undefined = curatedForOrg(row.org);
    const key = curated?.key ?? stationKeyForOrg(row.org);
    let st = byKey.get(key);
    if (!st) {
      st = {
        key,
        name: curated?.name ?? row.org.replace(/\s*\(.*\)\s*$/, ""),
        state: row.state ?? curated?.state ?? null,
        orgNames: [],
        recordCount: 0,
        curated: Boolean(curated),
        homepage: curated?.homepage,
        note: curated?.note,
      };
      byKey.set(key, st);
    }
    if (!st.orgNames.includes(row.org)) st.orgNames.push(row.org);
    // Counts from producing and contributing rows; a record listing the same org twice is rare.
    st.recordCount += Number(row.n);
    if (!st.state && row.state) st.state = row.state;
  }
  // Curated stations exist even with zero records, so a Forge install never 404s.
  for (const c of CURATED_STATIONS) {
    if (!byKey.has(c.key)) {
      byKey.set(c.key, { key: c.key, name: c.name, state: c.state, orgNames: [], recordCount: 0, curated: true, homepage: c.homepage, note: c.note });
    }
  }
  cache = { at: Date.now(), rows, byKey };
  return rows;
}

export async function findStation(input: string): Promise<Station | null> {
  await orgRows();
  const key = input.trim().toLowerCase();
  const direct = cache!.byKey.get(key);
  if (direct) return direct;
  // Accept a raw org name too ("PBS Wisconsin (WI)" style suffixes dropped).
  const cleaned = key.replace(/\s*\([a-z]{2}\)\s*$/, "");
  for (const st of Array.from(cache!.byKey.values())) {
    if (st.orgNames.some(o => o.toLowerCase() === cleaned || o.toLowerCase() === key)) return st;
  }
  return null;
}

export type StationListEntry = Pick<Station, "key" | "name" | "state" | "recordCount" | "curated" | "homepage" | "note"> & {
  orgNames: string[];
  /** False for stations catalogued in AAPB but not yet in the Online Reading Room snapshot (e.g. WUWM). */
  inSnapshot: boolean;
};

/** Two-letter postal code -> state name, so `state=WI` and `state=Wisconsin` behave the same. */
const STATE_NAMES: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado",
  ct: "connecticut", de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia",
  hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky",
  la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota",
  ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire",
  nj: "new jersey", nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota",
  oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island",
  sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont",
  va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming", pr: "puerto rico",
};

export function normalizeState(input: string | undefined): string | undefined {
  const s = input?.trim().toLowerCase();
  if (!s) return undefined;
  return STATE_NAMES[s] ?? s;
}

export async function listStations(opts: { state?: string; limit?: number } = {}): Promise<StationListEntry[]> {
  await orgRows();
  const state = normalizeState(opts.state);
  // Curated stations always appear, even at zero records, so a station install can find itself.
  let list = Array.from(cache!.byKey.values()).filter(s => s.recordCount > 0 || s.curated);
  if (state) {
    list = list.filter(s => (s.state ?? "").toLowerCase() === state
      || s.orgNames.some(o => o.toLowerCase().replace(/\s*\([a-z]{2}\)\s*$/, "").includes(state)));
  }
  // Curated stations first, then by size.
  list.sort((a, b) => Number(b.curated) - Number(a.curated) || b.recordCount - a.recordCount);
  return list.slice(0, opts.limit ?? 100).map(({ key, name, state, recordCount, curated, homepage, note, orgNames }) => ({
    key, name, state, recordCount, curated, homepage, note, orgNames, inSnapshot: recordCount > 0,
  }));
}

/** SQL condition matching any of the station's org names, producing or contributing. */
export function stationCond(orgNames: string[]): SQL | null {
  if (!orgNames.length) return sql`1 = 0`;
  return sql`EXISTS (SELECT 1 FROM archive_orgs fs WHERE fs.recordId = r.id AND fs.org IN (${sql.join(orgNames.map(o => sql`${o}`), sql`, `)}))`;
}

async function topValues(query: SQL, limit = 15): Promise<FacetValue[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = rowsOf(await db.execute(query)) as unknown as { value: string; n: number }[];
  return rows.slice(0, limit).map(r => ({ value: r.value, count: Number(r.n) }));
}

/** Profile numbers for a station: years, media mix, topics, series, decades. */
export async function stationProfile(station: Station) {
  const db = await getDb();
  const cond = stationCond(station.orgNames);
  if (!db || !station.orgNames.length) {
    return { yearMin: null as number | null, yearMax: null as number | null, mediaMix: [], topTopics: [], topSeries: [], decades: [] };
  }
  const [bounds, mediaMix, topTopics, topSeries, decades] = await Promise.all([
    db.execute(sql`SELECT MIN(r.year) AS ymin, MAX(r.year) AS ymax FROM archive_records r WHERE ${cond}`),
    topValues(sql`SELECT r.mediaType AS value, COUNT(*) AS n FROM archive_records r WHERE ${cond} GROUP BY r.mediaType ORDER BY n DESC`),
    topValues(sql`SELECT t.topic AS value, COUNT(*) AS n FROM archive_topics t JOIN archive_records r ON r.id = t.recordId WHERE ${cond} GROUP BY t.topic ORDER BY n DESC`, 12),
    topValues(sql`SELECT g.value AS value, COUNT(*) AS n FROM archive_tags g JOIN archive_records r ON r.id = g.recordId WHERE g.kind = 'series' AND ${cond} GROUP BY g.value ORDER BY n DESC`, 8),
    topValues(sql`SELECT CONCAT(FLOOR(r.year / 10) * 10, 's') AS value, COUNT(*) AS n FROM archive_records r WHERE r.year IS NOT NULL AND ${cond} GROUP BY value ORDER BY value`, 20),
  ]);
  const b = (rowsOf(bounds) as { ymin: number | null; ymax: number | null }[])[0];
  return { yearMin: b?.ymin ?? null, yearMax: b?.ymax ?? null, mediaMix, topTopics, topSeries, decades };
}

/** Records per year, optionally only those on a topic (anniversary / Then and Now work). */
export async function stationTimeline(station: Station, opts: { topic?: string; from?: number; to?: number } = {}) {
  const db = await getDb();
  if (!db || !station.orgNames.length) return [];
  const cond = stationCond(station.orgNames);
  const topic = opts.topic?.trim();
  const from = opts.from ?? 1900;
  const to = opts.to ?? 2100;
  const rows = (rowsOf(await db.execute(sql`
    SELECT r.year AS year, COUNT(*) AS n FROM archive_records r
    WHERE r.year BETWEEN ${from} AND ${to} AND ${cond}
      ${topic ? sql`AND EXISTS (SELECT 1 FROM archive_topics tt WHERE tt.recordId = r.id AND LOWER(tt.topic) = LOWER(${topic}))` : sql``}
    GROUP BY r.year ORDER BY r.year`)) as unknown) as { year: number; n: number }[];
  return rows.map(r => ({ year: Number(r.year), count: Number(r.n) }));
}

/** Resolve ?stations=wpr,pbs-wisconsin (keys or org names) to org-name lists. */
export async function resolveStations(values: string[]): Promise<{ orgNames: string[]; keys: string[]; missing: string[] }> {
  const orgNames = new Set<string>();
  const keys: string[] = [];
  const missing: string[] = [];
  for (const v of values) {
    const st = await findStation(v);
    if (!st) {
      missing.push(v);
      continue;
    }
    keys.push(st.key);
    st.orgNames.forEach(o => orgNames.add(o));
  }
  return { orgNames: Array.from(orgNames), keys, missing };
}

export { curatedByKey };
