import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { base64ToVec, embedText, EMBED_DIM, EMBED_MODEL_ID } from "./embedder";

/**
 * Semantic ("meaning") search over the AAPB snapshot.
 *
 * Every record is embedded offline (scripts/embed-records.ts) with the small
 * all-MiniLM-L6-v2 sentence model and stored in archive_embeddings. The vectors
 * are normalized, so cosine similarity is a plain dot product. At query time we
 * embed the question once and brute-force score the whole set in memory:
 * ~47k x 384 dims is ~18M multiply-adds, a few milliseconds per query. That is
 * why no vector database is needed at this size; a table of rows in TiDB is
 * enough. Swap in pgvector or Meilisearch when the set grows past a few
 * hundred thousand records or the app runs on several instances.
 */

const REFRESH_MS = 5 * 60 * 1000;
export const SEMANTIC_MIN_SCORE = 0.3;
export const SEMANTIC_MAX_HITS = 1000;

type Index = {
  ids: string[];
  pos: Map<string, number>;
  /** Row-major ids.length x 384 matrix. */
  mat: Float32Array;
  loadedAt: number;
};

let index: Index | null = null;
let loading: Promise<Index> | null = null;

function rowsOf(result: unknown): Record<string, unknown>[] {
  const r = result as [Record<string, unknown>[], unknown] | Record<string, unknown>[];
  return Array.isArray(r[0]) ? (r[0] as Record<string, unknown>[]) : (r as Record<string, unknown>[]);
}

async function loadIndex(): Promise<Index> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = rowsOf(await db.execute(
    sql`SELECT recordId, vec FROM archive_embeddings WHERE model = ${EMBED_MODEL_ID} ORDER BY recordId`
  ));
  const ids: string[] = [];
  const mat = new Float32Array(rows.length * EMBED_DIM);
  for (const row of rows) {
    const v = base64ToVec(row.vec as string);
    if (v.length !== EMBED_DIM) continue;
    const off = ids.length * EMBED_DIM;
    mat.set(v, off);
    ids.push(row.recordId as string);
  }
  const pos = new Map(ids.map((id, i) => [id, i]));
  return { ids, pos, mat: ids.length === rows.length ? mat : mat.slice(0, ids.length * EMBED_DIM), loadedAt: Date.now() };
}

async function refreshCount(): Promise<void> {
  if (!index) return;
  const db = await getDb();
  if (!db) return;
  const [row] = rowsOf(await db.execute(sql`SELECT COUNT(*) AS n FROM archive_embeddings WHERE model = ${EMBED_MODEL_ID}`));
  const n = Number(row?.n ?? 0);
  if (n !== index.ids.length) index = null;
}

export async function getSemanticIndex(): Promise<Index> {
  if (index && Date.now() - index.loadedAt < REFRESH_MS) return index;
  if (!loading) {
    loading = (async () => {
      try {
        await refreshCount();
        if (!index) index = await loadIndex();
        else index = { ...index, loadedAt: Date.now() };
        return index;
      } finally {
        loading = null;
      }
    })();
  }
  return loading;
}

export async function getSemanticStatus(): Promise<{ records: number; model: string; ready: boolean }> {
  const db = await getDb();
  if (!db) return { records: 0, model: EMBED_MODEL_ID, ready: false };
  const [row] = rowsOf(await db.execute(sql`SELECT COUNT(*) AS n FROM archive_embeddings`));
  return { records: Number(row?.n ?? 0), model: EMBED_MODEL_ID, ready: Number(row?.n ?? 0) > 0 };
}

export type SemanticHit = { id: string; score: number };

/** Top-K records by cosine similarity to the query text. */
export async function semanticSearch(query: string, opts: { k?: number; minScore?: number } = {}): Promise<SemanticHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const idx = await getSemanticIndex();
  if (!idx.ids.length) return [];
  const qv = await embedText(q);
  const k = Math.min(opts.k ?? 300, idx.ids.length);
  const minScore = opts.minScore ?? SEMANTIC_MIN_SCORE;
  const { mat, ids } = idx;
  // Fixed-size min-heap of (score, row) so we never sort 47k entries.
  const heapS = new Float32Array(k);
  const heapR = new Int32Array(k);
  let size = 0;
  const push = (s: number, r: number) => {
    if (size < k) {
      let i = size++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapS[p] <= s) break;
        heapS[i] = heapS[p];
        heapR[i] = heapR[p];
        i = p;
      }
      heapS[i] = s;
      heapR[i] = r;
      return;
    }
    if (s <= heapS[0]) return;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= k) break;
      const c = l + 1 < k && heapS[l + 1] < heapS[l] ? l + 1 : l;
      if (heapS[c] >= s) break;
      heapS[i] = heapS[c];
      heapR[i] = heapR[c];
      i = c;
    }
    heapS[i] = s;
    heapR[i] = r;
  };
  for (let r = 0; r < ids.length; r++) {
    const off = r * EMBED_DIM;
    let s = 0;
    for (let d = 0; d < EMBED_DIM; d++) s += qv[d] * mat[off + d];
    if (s >= minScore) push(s, r);
  }
  const hits: SemanticHit[] = [];
  for (let i = 0; i < size; i++) hits.push({ id: ids[heapR[i]], score: Math.round(heapS[i] * 1000) / 1000 });
  return hits.sort((a, b) => b.score - a.score);
}

/** Text used to embed a record: what a researcher would read on its catalog card. */
export function recordEmbeddingText(r: {
  title?: string | null;
  description?: string | null;
  year?: number | null;
  date?: string | null;
  mediaType?: string | null;
  topics?: string[];
  people?: string[];
  orgs?: string[];
  genres?: string[];
}): string {
  const parts = [
    r.title ?? "",
    r.year ? `Broadcast ${r.year}.` : r.date ? `Broadcast ${r.date}.` : "",
    (r.description ?? "").slice(0, 600),
    r.topics?.length ? `Topics: ${r.topics.slice(0, 12).join("; ")}.` : "",
    r.people?.length ? `People: ${r.people.slice(0, 12).join("; ")}.` : "",
    r.orgs?.length ? `Stations: ${r.orgs.slice(0, 6).join("; ")}.` : "",
    r.genres?.length ? `Genres: ${r.genres.slice(0, 6).join("; ")}.` : "",
  ];
  return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}
