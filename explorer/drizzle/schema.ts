import {
  bigint,
  index,
  int,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow (template starter, untouched).
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  teamRole: varchar("teamRole", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * One row per AAPB identifier (Online Reading Room item).
 * searchText holds title + description + topics + people + organizations for FULLTEXT search.
 */
export const archiveRecords = mysqlTable(
  "archive_records",
  {
    id: varchar("id", { length: 80 }).primaryKey(),
    datestamp: varchar("datestamp", { length: 40 }),
    title: varchar("title", { length: 512 }).notNull(),
    description: text("description"),
    searchText: mediumtext("searchText"),
    searchLower: mediumtext("searchLower"),
    titleLower: varchar("titleLower", { length: 512 }),
    date: varchar("date", { length: 64 }),
    year: int("year"),
    mediaType: varchar("mediaType", { length: 32 }),
    assetType: varchar("assetType", { length: 32 }),
    catalogUrl: varchar("catalogUrl", { length: 1024 }),
    thumbnailUrl: varchar("thumbnailUrl", { length: 1024 }),
    holdingInstitution: varchar("holdingInstitution", { length: 512 }),
    source: varchar("source", { length: 64 }).default("aapb_oai").notNull(),
  },
  t => [
    index("idx_records_year").on(t.year),
    index("idx_records_media").on(t.mediaType),
  ]
);

export type ArchiveRecord = typeof archiveRecords.$inferSelect;

export const archiveTopics = mysqlTable(
  "archive_topics",
  {
    recordId: varchar("recordId", { length: 80 }).notNull(),
    topic: varchar("topic", { length: 512 }).notNull(),
  },
  t => [index("idx_topics_record").on(t.recordId), index("idx_topics_topic").on(t.topic)]
);

export const archivePeople = mysqlTable(
  "archive_people",
  {
    recordId: varchar("recordId", { length: 80 }).notNull(),
    person: varchar("person", { length: 512 }).notNull(),
  },
  t => [index("idx_people_record").on(t.recordId), index("idx_people_person").on(t.person)]
);

export const archiveOrgs = mysqlTable(
  "archive_orgs",
  {
    recordId: varchar("recordId", { length: 80 }).notNull(),
    org: varchar("org", { length: 512 }).notNull(),
    role: mysqlEnum("role", ["producing", "contributing"]).notNull(),
  },
  t => [
    index("idx_orgs_record").on(t.recordId),
    index("idx_orgs_org").on(t.org),
    primaryKey({ columns: [t.recordId, t.org, t.role] }),
  ]
);

export const archiveStates = mysqlTable(
  "archive_states",
  {
    recordId: varchar("recordId", { length: 80 }).notNull(),
    state: varchar("state", { length: 64 }).notNull(),
  },
  t => [index("idx_states_record").on(t.recordId), index("idx_states_state").on(t.state)]
);

/**
 * Genres, collections and series from MODS <genre> and <relatedItem> elements.
 * Filled by scripts/enrich-mods.py + the importer; empty until the first enriched import.
 */
export const archiveTags = mysqlTable(
  "archive_tags",
  {
    recordId: varchar("recordId", { length: 80 }).notNull(),
    kind: mysqlEnum("kind", ["genre", "collection", "series"]).notNull(),
    value: varchar("value", { length: 512 }).notNull(),
  },
  t => [
    index("idx_tags_record").on(t.recordId),
    index("idx_tags_kind_value").on(t.kind, t.value),
    primaryKey({ columns: [t.recordId, t.kind, t.value] }),
  ]
);

export const archiveMeta = mysqlTable("archive_meta", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: text("value").notNull(),
});

/**
 * Sentence embeddings (all-MiniLM-L6-v2, 384 float32 LE) of each record's
 * title, description, topics, people and stations. Written by
 * scripts/embed-records.ts; loaded into memory by server/semantic.ts.
 */
export const archiveEmbeddings = mysqlTable("archive_embeddings", {
  recordId: varchar("recordId", { length: 80 }).primaryKey(),
  /** 384 float32 values as base64 (TiDB caps BINARY at 255 bytes). */
  vec: text("vec").notNull(),
  model: varchar("model", { length: 64 }).notNull(),
  textHash: varchar("textHash", { length: 64 }).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * Searchable transcript-ish text. Two sources today:
 *  - "catalog": transcript passages embedded in the AAPB catalog description
 *  - "aapb": full transcripts from /api/{id}/transcript (Transcripts Research Access)
 * Only short snippets are ever served publicly; the full text stays in this table.
 */
export const archiveTranscripts = mysqlTable(
  "archive_transcripts",
  {
    recordId: varchar("recordId", { length: 80 }).notNull(),
    source: mysqlEnum("source", ["catalog", "aapb"]).notNull(),
    text: mediumtext("text").notNull(),
    /** Lowercased text, used for word-boundary REGEXP matching (TiDB has no FULLTEXT). */
    searchLower: mediumtext("searchLower").notNull(),
    /** Unique lowercased words, space-separated: a smaller haystack for query scans. */
    tokens: mediumtext("tokens").notNull(),
    chars: bigint("chars", { mode: "number" }).notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  t => [primaryKey({ columns: [t.recordId, t.source] })]
);
