# AAPB Archive Explorer (production app)

Express + tRPC API, React UI and Drizzle schema for the AAPB Archive Explorer. The public JSON API lives at `/api/v1` (`server/archiveApi.ts`); the search engine is `server/archive.ts`, transcript matching in `server/transcripts.ts`, the in-process MiniLM embedder in `server/embedder.ts` and `server/semantic.ts`, and ask mode in `server/ask.ts`.

See the [repository README](../README.md) for the data pipeline, API reference and self-hosting steps.

```bash
pnpm install
node scripts/migrate.mjs
pnpm tsx scripts/import-aapb.ts ../harvest/data/records.enriched.jsonl
pnpm tsx scripts/embed-records.ts
pnpm tsx scripts/import-transcripts.ts
pnpm dev          # honors PORT (default 3000)
pnpm check        # typecheck
pnpm test         # vitest (needs DATABASE_URL; uses the snapshot database)
```

`server/_core/` holds platform glue (login, storage, LLM client). The public API routes do not require a login.
