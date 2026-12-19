import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";

/**
 * Transcript text search.
 *
 * AAPB's catalog searches a Solr `text` field that holds transcripts and
 * captions, so "Milwaukee" finds broadcasts where the word is only spoken.
 * TiDB has no FULLTEXT index, so we store transcript text lowercased in
 * archive_transcripts and match whole words with REGEXP, exactly like the
 * metadata search. Full text never leaves the server: the API and website get
 * short snippets only.
 */

function escapeRegex(token: string): string {
  return token.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

/**
 * Record ids whose transcript contains the words. One uncorrelated scan over the
 * unique-token column (about a third of the text size) beats a correlated EXISTS
 * evaluated per record; results are cached briefly so paging and ask mode reuse them.
 */
const ID_CACHE = new Map<string, { at: number; ids: string[] }>();
const ID_CACHE_TTL_MS = 5 * 60 * 1000;
const ID_CACHE_MAX = 150;
const MAX_IDS = 4000;

async function transcriptIds(tokens: string[], match: "all" | "any"): Promise<string[]> {
  const key = `${match}|${[...tokens].sort().join(" ")}`;
  const hit = ID_CACHE.get(key);
  if (hit && Date.now() - hit.at < ID_CACHE_TTL_MS) return hit.ids;
  const db = await getDb();
  if (!db) return [];
  const conds = tokens.map(t => sql`tokens REGEXP ${`(^|[^a-z0-9])${escapeRegex(t)}`}`);
  const inner = match === "any" ? sql.join(conds, sql` OR `) : sql.join(conds, sql` AND `);
  const rows = rowsOf(await db.execute(sql`SELECT recordId FROM archive_transcripts WHERE ${inner} LIMIT ${MAX_IDS}`));
  const ids = rows.map(r => r.recordId as string);
  if (ID_CACHE.size >= ID_CACHE_MAX) ID_CACHE.delete(ID_CACHE.keys().next().value as string);
  ID_CACHE.set(key, { at: Date.now(), ids });
  return ids;
}

/** SQL condition restricting archive_records r to records whose transcript has the words. */
export async function transcriptCond(tokens: string[], match: "all" | "any"): Promise<SQL | null> {
  if (!tokens.length) return null;
  const ids = await transcriptIds(tokens, match);
  if (!ids.length) return sql`1 = 0`;
  return sql`r.id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})`;
}

export function metadataAnyCond(tokens: string[]): SQL {
  if (!tokens.length) return sql`0`;
  return sql.join(tokens.map(t => sql`(r.searchLower REGEXP ${`(^|[^a-z0-9])${escapeRegex(t)}`})`), sql` OR `);
}

/** A window of text around the first query word, for highlighting on the page. */
export function makeSnippet(text: string, tokens: string[], width = 300): string | null {
  if (!tokens.length) return null;
  const lower = text.toLowerCase();
  let first = -1;
  for (const t of tokens) {
    const re = new RegExp(`(^|[^a-z0-9])${escapeRegex(t)}`, "g");
    const m = re.exec(lower);
    if (m && (first === -1 || m.index < first)) first = m.index;
  }
  if (first === -1) return null;
  let start = Math.max(0, first - 110);
  if (start > 0) {
    const sp = lower.indexOf(" ", start);
    if (sp !== -1 && sp < first) start = sp + 1;
  }
  let end = Math.min(text.length, start + width);
  if (end < text.length) {
    const sp = lower.lastIndexOf(" ", end);
    if (sp > first) end = sp;
  }
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
}

function rowsOf(result: unknown): Record<string, unknown>[] {
  const r = result as [Record<string, unknown>[], unknown] | Record<string, unknown>[];
  return Array.isArray(r[0]) ? (r[0] as Record<string, unknown>[]) : (r as Record<string, unknown>[]);
}

/** recordId -> snippet from whichever transcript source contains a query word. */
export async function snippetsForIds(ids: string[], tokens: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length || !tokens.length) return out;
  const db = await getDb();
  if (!db) return out;
  const idList = sql.join(ids.map(id => sql`${id}`), sql`, `);
  const rows = rowsOf(await db.execute(sql`
    SELECT recordId, source, text FROM archive_transcripts
    WHERE recordId IN (${idList}) ORDER BY (source = 'aapb') DESC`));
  for (const row of rows) {
    const id = row.recordId as string;
    if (out.has(id)) continue;
    const snippet = makeSnippet(row.text as string, tokens);
    if (snippet) out.set(id, snippet);
  }
  return out;
}

export async function transcriptSummary(recordId: string): Promise<
  { sources: { source: "catalog" | "aapb"; chars: number }[]; chars: number; excerpt: string } | null
> {
  const db = await getDb();
  if (!db) return null;
  const rows = rowsOf(await db.execute(sql`
    SELECT recordId, source, text, chars FROM archive_transcripts
    WHERE recordId = ${recordId} ORDER BY (source = 'aapb') DESC, chars DESC`));
  if (!rows.length) return null;
  const sources = rows.map(r => ({ source: r.source as "catalog" | "aapb", chars: Number(r.chars) }));
  const text = (rows[0].text as string).replace(/\s+/g, " ").trim();
  const excerpt = text.length > 1500 ? `${text.slice(0, 1500).replace(/\s+\S*$/, "")}…` : text;
  return { sources, chars: sources.reduce((s, x) => s + x.chars, 0), excerpt };
}
