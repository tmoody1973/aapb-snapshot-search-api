/**
 * Build the semantic index: embed every record's catalog card text with the
 * bundled all-MiniLM-L6-v2 model and store the vectors in archive_embeddings.
 *
 *   pnpm tsx scripts/embed-records.ts [path/to/records.enriched.jsonl]
 *   (default: ../aapb_harvest/records.enriched.jsonl if present, else records.jsonl)
 *
 * Re-runs are incremental: a record is re-embedded only when its text changed
 * (sha256 of the composed text is stored next to the vector).
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import mysql from "mysql2/promise";
import { dbConnectOptions } from "./dbUrl";
import { embedTexts, EMBED_MODEL_ID, vecToBase64 } from "../server/embedder";
import { recordEmbeddingText } from "../server/semantic";

type Rec = {
  identifier: string;
  title?: string;
  description?: string;
  year?: number | null;
  date?: string;
  media_type?: string;
  subjects?: string[];
  people?: string[];
  stations?: string[];
  genres?: string[];
};

const arg = process.argv[2] ?? process.env.AAPB_RECORDS;
const harvestDir = resolve(process.env.AAPB_DIR ?? "../aapb_harvest");
const enriched = `${harvestDir}/records.enriched.jsonl`;
const file = arg ?? (existsSync(enriched) ? enriched : `${harvestDir}/records.jsonl`);

async function main() {
  if (!existsSync(file)) throw new Error(`No records file at ${file}`);
  const conn = await mysql.createConnection(dbConnectOptions());
  const [existing] = await conn.query("SELECT recordId, textHash FROM archive_embeddings WHERE model = ?", [EMBED_MODEL_ID]);
  const have = new Map((existing as { recordId: string; textHash: string }[]).map(r => [r.recordId, r.textHash]));
  const started = Date.now();
  let seen = 0, fresh = 0, skipped = 0;
  let ids: string[] = [], texts: string[] = [], hashes: string[] = [];

  const flush = async () => {
    if (!ids.length) return;
    const vectors = await embedTexts(texts);
    const values: unknown[] = [];
    ids.forEach((id, i) => values.push(id, vecToBase64(vectors[i]), EMBED_MODEL_ID, hashes[i]));
    const placeholders = ids.map(() => "(?, ?, ?, ?)").join(", ");
    await conn.query(
      `INSERT INTO archive_embeddings (recordId, vec, model, textHash) VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE vec = VALUES(vec), model = VALUES(model), textHash = VALUES(textHash)`,
      values
    );
    ids = []; texts = []; hashes = [];
  };

  const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let r: Rec;
    try {
      r = JSON.parse(line) as Rec;
    } catch {
      continue;
    }
    seen++;
    const id = r.identifier?.replace(/_/g, "-");
    if (!id) continue;
    const text = recordEmbeddingText({
      title: r.title,
      description: r.description,
      year: r.year ?? (r.date ? parseInt(r.date.slice(0, 4), 10) : null),
      date: r.date,
      mediaType: r.media_type,
      topics: r.subjects,
      people: r.people,
      orgs: r.stations,
      genres: r.genres,
    });
    const hash = createHash("sha256").update(text).digest("hex");
    if (have.get(id) === hash) {
      skipped++;
      continue;
    }
    ids.push(id); texts.push(text); hashes.push(hash); fresh++;
    if (ids.length >= 64) await flush();
    if (seen % 5000 === 0) {
      console.log(`${seen} read · ${fresh} to embed · ${skipped} unchanged · ${((Date.now() - started) / 1000).toFixed(0)}s`);
    }
  }
  await flush();
  const [count] = await conn.query("SELECT COUNT(*) AS n FROM archive_embeddings");
  console.log(`done: ${fresh} embedded, ${skipped} unchanged; table now ${(count as { n: number }[])[0].n} vectors (${((Date.now() - started) / 1000).toFixed(0)}s)`);
  await conn.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
