import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";
import { SEMANTIC_MAX_HITS, SEMANTIC_MIN_SCORE, semanticSearch } from "./semantic";
import { metadataAnyCond, snippetsForIds, transcriptCond, transcriptSummary } from "./transcripts";
import type {
  ArchiveDetail,
  ArchiveFilters,
  ArchiveListItem,
  CollectionStats,
  FacetKey,
  FacetValue,
  RecordResponse,
  SearchParams,
  SearchResponse,
  TextScope,
} from "../shared/archiveTypes";

/**
 * Archive search over the imported AAPB snapshot.
 *
 * The managed database is TiDB, which has no FULLTEXT indexes, so keyword
 * matching uses word-boundary regular expressions: every query token must start
 * a word in the search text ("milw" finds Milwaukee, "rent" does not match
 * "current"). Title matches score higher than matches elsewhere.
 */

const MAX_TOKENS = 8;
const FACET_LIMIT = 20;

function tokenize(q: string | undefined): string[] {
  if (!q) return [];
  const tokens = (q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.'-]*/gu) ?? [])
    .map(t => t.replace(/[.'-]+$/, ""))
    .filter(t => t.length >= 2);
  return Array.from(new Set(tokens)).slice(0, MAX_TOKENS);
}

function escapeRegex(token: string): string {
  return token.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

function inList(values: string[]): SQL {
  return sql.join(values.map(v => sql`${v}`), sql`, `);
}

type FilterKey = keyof ArchiveFilters;

function facetFilterCond(key: FilterKey, f: ArchiveFilters): SQL | null {
  switch (key) {
    case "states":
      return sql`EXISTS (SELECT 1 FROM archive_states fs WHERE fs.recordId = r.id AND fs.state IN (${inList(f.states!)}))`;
    case "producingOrgs":
      return sql`EXISTS (SELECT 1 FROM archive_orgs fo WHERE fo.recordId = r.id AND fo.role = 'producing' AND fo.org IN (${inList(f.producingOrgs!)}))`;
    case "contributingOrgs":
      return sql`EXISTS (SELECT 1 FROM archive_orgs fc WHERE fc.recordId = r.id AND fc.role = 'contributing' AND fc.org IN (${inList(f.contributingOrgs!)}))`;
    case "anyOrgs":
      return sql`EXISTS (SELECT 1 FROM archive_orgs fa WHERE fa.recordId = r.id AND fa.org IN (${inList(f.anyOrgs!)}))`;
    case "mediaTypes":
      return sql`r.mediaType IN (${inList(f.mediaTypes!)})`;
    case "topics":
      return sql`EXISTS (SELECT 1 FROM archive_topics ft WHERE ft.recordId = r.id AND ft.topic IN (${inList(f.topics!)}))`;
    case "genres":
      return sql`EXISTS (SELECT 1 FROM archive_tags fg WHERE fg.recordId = r.id AND fg.kind = 'genre' AND fg.value IN (${inList(f.genres!)}))`;
    case "collections":
      return sql`EXISTS (SELECT 1 FROM archive_tags fc2 WHERE fc2.recordId = r.id AND fc2.kind IN ('collection', 'series') AND fc2.value IN (${inList(f.collections!)}))`;
    default:
      return null;
  }
}

type ExcludeKey = FilterKey | "year" | "date";

/**
 * Each facet skips its own filter so it can show alternatives, but anyOrgs
 * scopes the whole result set (a station page) and is never skipped, so topic,
 * decade and media counts stay within that station.
 */
function facetExclude(exclude: ExcludeKey[]): ExcludeKey[] {
  return exclude.filter(e => e !== "anyOrgs");
}

function combine(conds: (SQL | null | undefined | false)[]): SQL {
  const kept = conds.filter(Boolean) as SQL[];
  return kept.length ? sql.join(kept, sql` AND `) : sql`1 = 1`;
}

/** Metadata keyword condition: every word (or any word, with match=any) starts a word in searchLower. */
function metadataCond(tokens: string[], match: "all" | "any"): SQL | null {
  if (!tokens.length) return null;
  const tokenConds = tokens.map(token => sql`r.searchLower REGEXP ${`(^|[^a-z0-9])${escapeRegex(token)}`}`);
  if (tokenConds.length === 1) return tokenConds[0];
  return match === "any" ? sql`(${sql.join(tokenConds, sql` OR `)})` : sql.join(tokenConds, sql` AND `);
}

/** Keyword condition over metadata, transcripts, or both. */
/**
 * Metadata matches as an id list, cached for 5 minutes like transcript matches.
 * A REGEXP scan of 195k searchLower values costs ~0.8 s, and a request needs the
 * search condition ~11 times (count, page, 7 facets, decades); with the list they
 * all become primary-key lookups. Lists at or above the cap fall back to REGEXP
 * so totals stay exact for very broad words.
 */
const META_CACHE = new Map<string, { at: number; ids: string[] | null }>();
const META_CACHE_TTL_MS = 5 * 60 * 1000;
const META_CACHE_MAX = 300;
const META_MAX_IDS = 6000;

async function metadataIdList(tokens: string[], match: "all" | "any"): Promise<string[] | null> {
  const key = `${match}|${[...tokens].sort().join(" ")}`;
  const hit = META_CACHE.get(key);
  if (hit && Date.now() - hit.at < META_CACHE_TTL_MS) return hit.ids;
  const db = await getDb();
  if (!db) return null;
  const rows = rowsOf(await db.execute(sql`
    SELECT r.id AS id FROM archive_records r
    WHERE ${metadataCond(tokens, match)!} LIMIT ${META_MAX_IDS + 1}`));
  const ids = rows.map(r => r.id as string);
  const list = ids.length > META_MAX_IDS ? null : ids;
  if (META_CACHE.size >= META_CACHE_MAX) META_CACHE.delete(META_CACHE.keys().next().value as string);
  META_CACHE.set(key, { at: Date.now(), ids: list });
  return list;
}

function idListCond(ids: string[]): SQL {
  return ids.length ? sql`r.id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})` : sql`1 = 0`;
}

/** Keyword condition over metadata, transcripts, or both. */
async function keywordCond(tokens: string[], match: "all" | "any", scope: TextScope): Promise<SQL | null> {
  if (!tokens.length) return null;
  const metaPromise =
    scope === "transcript"
      ? null
      : metadataIdList(tokens, match).then(ids => (ids ? idListCond(ids) : metadataCond(tokens, match)));
  const txPromise = scope === "metadata" ? null : transcriptCond(tokens, match);
  const [meta, tx] = await Promise.all([metaPromise, txPromise]);
  if (scope === "metadata") return meta;
  if (scope === "transcript") return tx;
  return meta && tx ? sql`(${meta} OR ${tx})` : (meta ?? tx);
}

function filterConds(f: ArchiveFilters, exclude: ExcludeKey[] = []): SQL[] {
  const conds: SQL[] = [];
  if (f.date && !exclude.includes("date")) {
    const d = f.date.replace(/[^0-9-]/g, "").slice(0, 10);
    if (d.length >= 4) conds.push(sql`LEFT(r.date, ${d.length}) = ${d}`);
  }
  if (f.states?.length && !exclude.includes("states")) conds.push(facetFilterCond("states", f)!);
  if (f.producingOrgs?.length && !exclude.includes("producingOrgs")) conds.push(facetFilterCond("producingOrgs", f)!);
  if (f.contributingOrgs?.length && !exclude.includes("contributingOrgs")) conds.push(facetFilterCond("contributingOrgs", f)!);
  if (f.anyOrgs?.length && !exclude.includes("anyOrgs")) conds.push(facetFilterCond("anyOrgs", f)!);
  if (f.mediaTypes?.length && !exclude.includes("mediaTypes")) conds.push(facetFilterCond("mediaTypes", f)!);
  if (f.topics?.length && !exclude.includes("topics")) conds.push(facetFilterCond("topics", f)!);
  if (f.genres?.length && !exclude.includes("genres")) conds.push(facetFilterCond("genres", f)!);
  if (f.collections?.length && !exclude.includes("collections")) conds.push(facetFilterCond("collections", f)!);
  if (!exclude.includes("year")) {
    if (typeof f.yearFrom === "number") conds.push(sql`r.year >= ${f.yearFrom}`);
    if (typeof f.yearTo === "number") conds.push(sql`r.year <= ${f.yearTo}`);
  }
  return conds;
}


function scoreExpr(tokens: string[]): SQL {
  if (!tokens.length) return sql`0`;
  const parts = tokens.map(token => {
    const pattern = `(^|[^a-z0-9])${escapeRegex(token)}`;
    return sql`((r.titleLower REGEXP ${pattern}) * 4 + (r.searchLower REGEXP ${pattern}) * 1)`;
  });
  return sql.join(parts, sql` + `);
}

function qtime(started: number) {
  return Number((performance.now() - started).toFixed(1));
}

function rowsOf(result: unknown): Record<string, unknown>[] {
  const r = result as [Record<string, unknown>[], unknown] | Record<string, unknown>[];
  return Array.isArray(r[0]) ? (r[0] as Record<string, unknown>[]) : (r as Record<string, unknown>[]);
}

async function attachListFields(items: ArchiveListItem[]): Promise<void> {
  if (!items.length) return;
  const db = await getDb();
  if (!db) return;
  const ids = items.map(i => i.id);
  const idList = sql.join(ids.map(id => sql`${id}`), sql`, `);
  const orgRows = rowsOf(await db.execute(
    sql`SELECT recordId, org FROM archive_orgs WHERE role = 'producing' AND recordId IN (${idList}) ORDER BY org`
  ));
  const stateRows = rowsOf(await db.execute(
    sql`SELECT recordId, state FROM archive_states WHERE recordId IN (${idList}) ORDER BY state`
  ));
  const byId = new Map(items.map(i => [i.id, i]));
  for (const row of orgRows) byId.get(row.recordId as string)?.producingOrgs.push(row.org as string);
  for (const row of stateRows) byId.get(row.recordId as string)?.states.push(row.state as string);
}

/** MODS titles carry XML entities ("Here &amp; Now"); show them decoded. */
function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ");
}

function toListItem(row: Record<string, unknown>): ArchiveListItem {
  return {
    id: row.id as string,
    title: decodeEntities((row.title as string) ?? ""),
    date: (row.date as string) || null,
    year: row.year == null ? null : Number(row.year),
    mediaType: (row.mediaType as string) || null,
    thumbnailUrl: (row.thumbnailUrl as string) || null,
    description: row.description ? decodeEntities(row.description as string) : null,
    producingOrgs: [],
    states: [],
  };
}

async function computeFacets(
  filters: ArchiveFilters,
  searchCond: SQL | null
): Promise<{ facets: Record<FacetKey, FacetValue[]>; orgStates: Record<string, string[]> }> {
  const db = await getDb();
  const empty = { states: [], producingOrgs: [], contributingOrgs: [], mediaTypes: [], topics: [], genres: [], collections: [] } as Record<FacetKey, FacetValue[]>;
  if (!db) return { facets: empty, orgStates: {} };
  const w = (exclude: (FilterKey | "year" | "date")[]) => combine([searchCond, ...filterConds(filters, facetExclude(exclude))]);
  // TiDB rejects ORDER BY inside UNION branches, so each facet is its own query;
  // they run in parallel so the extra round trips overlap.
  const facet = (q: SQL) =>
    db.execute(q).then(rowsOf).then(rows => rows.map(r => ({ value: String(r.value), count: Number(r.n) })));
  const [states, producingOrgs, contributingOrgs, mediaTypes, topics, genres, collections] = await Promise.all([
    facet(sql`SELECT f.state AS value, COUNT(*) AS n FROM archive_states f JOIN archive_records r ON r.id = f.recordId
         WHERE ${w(["states"])} GROUP BY f.state ORDER BY n DESC, value ASC LIMIT ${FACET_LIMIT}`),
    facet(sql`SELECT f.org AS value, COUNT(*) AS n FROM archive_orgs f JOIN archive_records r ON r.id = f.recordId
         WHERE f.role = 'producing' AND ${w(["producingOrgs"])} GROUP BY f.org ORDER BY n DESC, value ASC LIMIT ${FACET_LIMIT}`),
    facet(sql`SELECT f.org AS value, COUNT(*) AS n FROM archive_orgs f JOIN archive_records r ON r.id = f.recordId
         WHERE f.role = 'contributing' AND ${w(["contributingOrgs"])} GROUP BY f.org ORDER BY n DESC, value ASC LIMIT 10`),
    facet(sql`SELECT r.mediaType AS value, COUNT(*) AS n FROM archive_records r
         WHERE r.mediaType <> '' AND ${w(["mediaTypes"])} GROUP BY r.mediaType ORDER BY n DESC LIMIT 10`),
    facet(sql`SELECT f.topic AS value, COUNT(*) AS n FROM archive_topics f JOIN archive_records r ON r.id = f.recordId
         WHERE ${w(["topics"])} GROUP BY f.topic ORDER BY n DESC, value ASC LIMIT ${FACET_LIMIT}`),
    facet(sql`SELECT f.value AS value, COUNT(*) AS n FROM archive_tags f JOIN archive_records r ON r.id = f.recordId
         WHERE f.kind = 'genre' AND ${w(["genres"])} GROUP BY f.value ORDER BY n DESC, value ASC LIMIT ${FACET_LIMIT}`),
    facet(sql`SELECT f.value AS value, COUNT(*) AS n FROM archive_tags f JOIN archive_records r ON r.id = f.recordId
         WHERE f.kind IN ('collection', 'series') AND ${w(["collections"])} GROUP BY f.value ORDER BY n DESC, value ASC LIMIT 10`),
  ]);
  // AAPB's catalog groups contributing organizations by state; give the UI the same map.
  const orgStates: Record<string, string[]> = {};
  if (contributingOrgs.length) {
    const orgList = inList(contributingOrgs.map(o => o.value));
    const rows = rowsOf(await db.execute(sql`
      SELECT DISTINCT o.org AS org, s.state AS state
      FROM archive_orgs o JOIN archive_states s ON s.recordId = o.recordId
      WHERE o.role = 'contributing' AND o.org IN (${orgList})
      ORDER BY state ASC`));
    for (const row of rows) {
      const org = row.org as string;
      (orgStates[org] ??= []).push(row.state as string);
    }
  }
  return { facets: { states, producingOrgs, contributingOrgs, mediaTypes, topics, genres, collections }, orgStates };
}

async function computeDecades(filters: ArchiveFilters, searchCond: SQL | null): Promise<FacetValue[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = rowsOf(await db.execute(sql`
    SELECT FLOOR(r.year / 10) * 10 AS decade, COUNT(*) AS n FROM archive_records r
    WHERE r.year IS NOT NULL AND ${combine([searchCond, ...filterConds(filters, facetExclude(["year"]))])}
    GROUP BY decade ORDER BY decade ASC`));
  return rows.map(r => ({ value: `${r.decade}s`, count: Number(r.n) }));
}

export async function searchArchive(params: SearchParams): Promise<SearchResponse> {
  const started = performance.now();
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const filters = params.filters ?? {};
  const tokens = tokenize(params.q);
  const match = params.match ?? "all";
  const scope: TextScope = params.in ?? "all";
  const pageSize = Math.min(Math.max(params.pageSize || 20, 1), 100);
  const page = Math.max(params.page || 1, 1);
  const offset = (page - 1) * pageSize;

  // Semantic mode ranks by embedding similarity: the keyword conditions are
  // replaced by the set of semantically close records, and filters apply on top.
  let semanticHits: Map<string, number> | null = null;
  let searchCond: SQL | null;
  if (params.semantic && tokens.length) {
    const hits = await semanticSearch(params.q ?? "", {
      k: SEMANTIC_MAX_HITS,
      minScore: params.minScore ?? SEMANTIC_MIN_SCORE,
    });
    semanticHits = new Map(hits.map(h => [h.id, h.score]));
    searchCond = hits.length ? sql`r.id IN (${inList(hits.map(h => h.id))})` : sql`1 = 0`;
  } else {
    searchCond = await keywordCond(tokens, match, scope);
  }
  const where = combine([searchCond, ...filterConds(filters)]);
  const fields = sql`r.id, r.title, r.date, r.year, r.mediaType, r.thumbnailUrl, r.description`;
  // Facets and decades do not depend on the page, so they run alongside it.
  const sides = Promise.all([computeFacets(filters, searchCond), computeDecades(filters, searchCond)]);
  let results: ArchiveListItem[];
  let total: number;

  if (semanticHits) {
    const rows = rowsOf(await db.execute(sql`SELECT ${fields} FROM archive_records r WHERE ${where}`));
    const all: ArchiveListItem[] = rows.map(row => ({
      ...toListItem(row),
      score: semanticHits!.get(row.id as string) ?? null,
      matchSource: "semantic" as const,
    }));
    const byYear = (dir: 1 | -1) => (a: ArchiveListItem, b: ArchiveListItem) =>
      (a.year == null ? 1 : 0) - (b.year == null ? 1 : 0) ||
      dir * ((a.year ?? 0) - (b.year ?? 0)) ||
      a.title.localeCompare(b.title);
    all.sort(
      params.sort === "newest" ? byYear(-1) : params.sort === "oldest" ? byYear(1) : (a, b) => (b.score ?? 0) - (a.score ?? 0)
    );
    total = all.length;
    results = all.slice(offset, offset + pageSize);
  } else {
    const score = scoreExpr(tokens);
    const metaHit = scope === "transcript" ? sql`0` : metadataAnyCond(tokens);
    const order =
      params.sort === "oldest"
        ? sql`(r.year IS NULL), r.year ASC, r.title ASC`
        : params.sort === "newest" || !tokens.length
          ? sql`(r.year IS NULL), r.year DESC, r.title ASC`
          : sql`${score} DESC, (r.year IS NULL), r.year DESC`;
    const [countRows, resultRows] = await Promise.all([
      db.execute(sql`SELECT COUNT(*) AS n FROM archive_records r WHERE ${where}`),
      db.execute(sql`
        SELECT ${fields}, (${metaHit}) AS metaHit
        FROM archive_records r WHERE ${where}
        ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`),
    ]);
    const rows = rowsOf(resultRows);
    results = rows.map(row => ({ ...toListItem(row), matchSource: "metadata" as const }));
    total = Number(rowsOf(countRows)[0]?.n ?? 0);
    if (tokens.length && scope !== "metadata" && results.length) {
      const snippets = await snippetsForIds(results.map(r => r.id), tokens);
      rows.forEach((row, i) => {
        const snippet = snippets.get(results[i].id);
        if (snippet) {
          results[i].snippet = snippet;
          if (!Number(row.metaHit)) results[i].matchSource = "transcript";
        }
      });
    }
  }

  const [[facetData, decades]] = await Promise.all([sides, attachListFields(results)]);
  return {
    total,
    page,
    pageSize,
    tookMs: qtime(started),
    results,
    facets: facetData.facets,
    decades,
    orgStates: facetData.orgStates,
    mode: semanticHits ? "semantic" : "keyword",
    in: scope,
    highlight: tokens,
  };
}

export async function getRecord(id: string): Promise<RecordResponse | null> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const normalized = id.trim().replace(/_/g, "-");
  const [row] = rowsOf(await db.execute(sql`
    SELECT r.* FROM archive_records r WHERE r.id = ${normalized} LIMIT 1`));
  if (!row) return null;
  const rid = sql`${normalized}`;
  const [topics, people, orgs, states, tags] = await Promise.all([
    db.execute(sql`SELECT topic FROM archive_topics WHERE recordId = ${rid} ORDER BY topic`),
    db.execute(sql`SELECT person FROM archive_people WHERE recordId = ${rid} ORDER BY person`),
    db.execute(sql`SELECT org, role FROM archive_orgs WHERE recordId = ${rid} ORDER BY role, org`),
    db.execute(sql`SELECT state FROM archive_states WHERE recordId = ${rid} ORDER BY state`),
    db.execute(sql`SELECT kind, value FROM archive_tags WHERE recordId = ${rid} ORDER BY kind, value`),
  ]);
  const tagRows = rowsOf(tags);
  const tagsOf = (kind: string) => tagRows.filter(t => t.kind === kind).map(t => t.value as string);
  const record: ArchiveDetail = {
    ...toListItem(row),
    datestamp: (row.datestamp as string) || null,
    catalogUrl: (row.catalogUrl as string) || null,
    holdingInstitution: (row.holdingInstitution as string) || null,
    source: (row.source as string) || "aapb_oai",
    topics: rowsOf(topics).map(r => r.topic as string),
    people: rowsOf(people).map(r => r.person as string),
    contributingOrgs: rowsOf(orgs).filter(o => o.role === "contributing").map(o => o.org as string),
    genres: tagsOf("genre"),
    collections: tagsOf("collection"),
    series: tagsOf("series"),
    producingOrgs: rowsOf(orgs).filter(o => o.role === "producing").map(o => o.org as string),
    states: rowsOf(states).map(r => r.state as string),
  };
  let related: ArchiveListItem[] = [];
  if (record.topics.length) {
    const topicList = sql.join(record.topics.slice(0, 12).map(t => sql`${t}`), sql`, `);
    const relatedRows = rowsOf(await db.execute(sql`
      SELECT t2.recordId AS id, COUNT(*) AS shared FROM archive_topics t1
      JOIN archive_topics t2 ON t2.topic = t1.topic
      WHERE t1.recordId = ${rid} AND t2.recordId <> ${rid} AND t2.topic IN (${topicList})
      GROUP BY t2.recordId ORDER BY shared DESC LIMIT 6`));
    const ids = relatedRows.map(r => r.id as string);
    if (ids.length) {
      const idList = sql.join(ids.map(i => sql`${i}`), sql`, `);
      const recRows = rowsOf(await db.execute(sql`
        SELECT id, title, date, year, mediaType, thumbnailUrl, description FROM archive_records WHERE id IN (${idList})`));
      const order = new Map(ids.map((id, i) => [id, i]));
      related = recRows.map(toListItem).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      await attachListFields(related);
    }
  }
  const transcript = await transcriptSummary(normalized);
  return { record, related, transcript };
}

export async function getStats(): Promise<CollectionStats> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const facet = (rows: Record<string, unknown>[]) => rows.map(r => ({ value: String(r.value), count: Number(r.n) }));
  const [totals, media, states, stations, topics, genres, meta] = await Promise.all([
    db.execute(sql`SELECT COUNT(*) AS n, MIN(year) AS ymin, MAX(year) AS ymax FROM archive_records`),
    db.execute(sql`SELECT mediaType AS value, COUNT(*) AS n FROM archive_records WHERE mediaType <> '' GROUP BY mediaType ORDER BY n DESC`),
    db.execute(sql`SELECT state AS value, COUNT(*) AS n FROM archive_states GROUP BY state ORDER BY n DESC LIMIT 8`),
    db.execute(sql`SELECT org AS value, COUNT(*) AS n FROM archive_orgs WHERE role='producing' GROUP BY org ORDER BY n DESC LIMIT 8`),
    db.execute(sql`SELECT topic AS value, COUNT(*) AS n FROM archive_topics GROUP BY topic ORDER BY n DESC LIMIT 10`),
    db.execute(sql`SELECT value, COUNT(*) AS n FROM archive_tags WHERE kind = 'genre' GROUP BY value ORDER BY n DESC LIMIT 10`),
    db.execute(sql`SELECT \`key\`, \`value\` FROM archive_meta WHERE \`key\` = 'lastImport'`),
  ]);
  const t = rowsOf(totals)[0] ?? {};
  const [counts] = await Promise.all([
    db.execute(sql`
      SELECT
        (SELECT COUNT(DISTINCT org) FROM archive_orgs WHERE role='producing') AS stations,
        (SELECT COUNT(DISTINCT state) FROM archive_states) AS states,
        (SELECT COUNT(DISTINCT topic) FROM archive_topics) AS topics,
        (SELECT COUNT(*) FROM archive_records r WHERE r.searchLower REGEXP 'milwaukee') AS milwaukee,
        (SELECT COUNT(*) FROM archive_states WHERE state='Wisconsin') AS wisconsin`),
  ]);
  const c = rowsOf(counts)[0] ?? {};
  return {
    totalRecords: Number(t.n ?? 0),
    stations: Number(c.stations ?? 0),
    states: Number(c.states ?? 0),
    topics: Number(c.topics ?? 0),
    yearMin: t.ymin == null ? null : Number(t.ymin),
    yearMax: t.ymax == null ? null : Number(t.ymax),
    mediaMix: facet(rowsOf(media)),
    topStates: facet(rowsOf(states)),
    topStations: facet(rowsOf(stations)),
    topTopics: facet(rowsOf(topics)),
    topGenres: facet(rowsOf(genres)),
    milwaukeeCount: Number(c.milwaukee ?? 0),
    wisconsinCount: Number(c.wisconsin ?? 0),
    lastImport: (rowsOf(meta)[0]?.value as string) ?? null,
  };
}

/** Home-page showcases: everything that mentions Milwaukee, and everything about Wisconsin. */
export async function getFeatured(limit = 6): Promise<{ milwaukee: SearchResponse; wisconsin: SearchResponse }> {
  const [milwaukee, wisconsin] = await Promise.all([
    searchArchive({ q: "milwaukee", filters: {}, page: 1, pageSize: limit, sort: "relevance" }),
    searchArchive({ q: "", filters: { states: ["Wisconsin"] }, page: 1, pageSize: limit, sort: "newest" }),
  ]);
  return { milwaukee, wisconsin };
}
