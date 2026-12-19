// Applies drizzle/*.sql migrations that are not yet recorded in __drizzle_migrations.
// drizzle-kit migrate runs DDL inside a transaction, which TiDB rejects, so we apply
// statements one at a time and record each file in drizzle's own bookkeeping table.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { dbConnectOptions } from "./dbUrl.ts";

const dir = path.resolve("drizzle");
const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8"));
const conn = await mysql.createConnection(dbConnectOptions());
await conn.query(`CREATE TABLE IF NOT EXISTS __drizzle_migrations (
  id SERIAL PRIMARY KEY,
  hash varchar(64) NOT NULL,
  created_at bigint)`);
const [done] = await conn.query("SELECT hash FROM __drizzle_migrations");
const seen = new Set(done.map(r => r.hash));
let applied = 0;
for (const entry of journal.entries) {
  const file = path.join(dir, `${entry.tag}.sql`);
  if (!fs.existsSync(file)) continue;
  const sqlText = fs.readFileSync(file, "utf8");
  const hash = crypto.createHash("sha256").update(sqlText).digest("hex");
  if (seen.has(hash)) continue;
  for (const stmt of sqlText.split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean)) {
    await conn.query(stmt);
  }
  await conn.query("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)", [hash, Date.now()]);
  console.log("applied", entry.tag);
  applied++;
}
console.log(applied ? `done: ${applied} migration(s)` : "nothing to apply");
await conn.end();
