/**
 * Load transcript text (transcripts.jsonl.gz from aapb_harvest/fetch_transcripts.py)
 * into archive_transcripts, so search can look inside what was said.
 *
 *   pnpm tsx scripts/import-transcripts.ts [path/to/transcripts.jsonl.gz]
 *   (default: ../aapb_harvest/transcripts.jsonl.gz or $AAPB_TRANSCRIPTS)
 *
 * Only recordId, chars, searchLower (lowercased) and the text itself are stored;
 * the public API and website return snippets only.
 */
import "dotenv/config";
import { createReadStream, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { extname, resolve } from "node:path";
import mysql from "mysql2/promise";
import { dbConnectOptions } from "./dbUrl";

const harvestDir = resolve(process.env.AAPB_DIR ?? "../aapb_harvest");
const file = process.argv[2] ?? process.env.AAPB_TRANSCRIPTS ?? `${harvestDir}/transcripts.jsonl.gz`;
if (!existsSync(file)) {
  console.error(`No transcript file at ${file}`);
  process.exit(1);
}

const MAX_CHARS = 3_000_000;

/** Unique lowercased words (2+ letters/digits), space-separated. */
export function tokenText(text: string): string {
  const set = new Set<string>();
  for (const m of text.toLowerCase().matchAll(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)) {
    const t = m[0].replace(/[.'-]+$/, "");
    if (t.length >= 2) set.add(t);
  }
  return [...set].join(" ");
} // stay well under MEDIUMTEXT and keep rows fast to scan

type Row = { id: string; source: string; chars: number; text: string };

async function main() {
  const conn = await mysql.createConnection(dbConnectOptions());
  const [existing] = await conn.query(
    "SELECT recordId, chars, (tokens = '') AS noTokens FROM archive_transcripts WHERE source = 'aapb'"
  );
  const have = new Map((existing as { recordId: string; chars: number; noTokens: number }[]).map(r => [r.recordId, r]));
  const started = Date.now();
  let seen = 0, fresh = 0, skipped = 0;
  let batch: Row[] = [];

  const flush = async () => {
    if (!batch.length) return;
    const values = batch.flatMap(r => [r.id, "aapb", r.text, r.text.toLowerCase(), tokenText(r.text), r.text.length]);
    const placeholders = batch.map(() => "(?, ?, ?, ?, ?, ?)").join(", ");
    await conn.query(
      `INSERT INTO archive_transcripts (recordId, source, text, searchLower, tokens, chars) VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE text = VALUES(text), searchLower = VALUES(searchLower), tokens = VALUES(tokens), chars = VALUES(chars)`,
      values
    );
    batch = [];
  };

  const stream = createReadStream(file);
  const input = extname(file) === ".gz" ? stream.pipe(createGunzip()) : stream;
  const rl = createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let r: Row;
    try {
      r = JSON.parse(line) as Row;
    } catch {
      continue;
    }
    seen++;
    if (!r.id || !r.text) continue;
    const text = r.text.replace(/\u0000/g, "").trim().slice(0, MAX_CHARS);
    const prev = have.get(r.id);
    if (prev && Number(prev.chars) === text.length && !Number(prev.noTokens)) {
      skipped++;
      continue;
    }
    batch.push({ ...r, text });
    fresh++;
    if (batch.length >= 25) await flush();
    if (seen % 2000 === 0) {
      console.log(`${seen} read · ${fresh} new · ${skipped} unchanged · ${((Date.now() - started) / 1000).toFixed(0)}s`);
    }
  }
  await flush();
  const [count] = await conn.query("SELECT COUNT(*) AS n, SUM(chars) AS chars FROM archive_transcripts");
  const c = (count as { n: number; chars: number }[])[0];
  console.log(`done: ${fresh} imported, ${skipped} unchanged; table now ${c.n} transcripts, ${(Number(c.chars) / 1e6).toFixed(1)}M characters`);
  await conn.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
