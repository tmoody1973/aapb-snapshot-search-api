import type { ArchiveFilters, SearchParams, SortOrder, TextScope } from "../shared/archiveTypes";

/**
 * Parses the public query-string form of a search into SearchParams.
 *
 * Accepts repeated params (?states=Wisconsin&states=Iowa) or comma-separated
 * values (?states=Wisconsin,Iowa). Both snake_case (API style, year_from) and
 * camelCase (web app style, yearFrom) spellings work.
 */

/** Query-string filters. anyOrgs is set by the station routes, not read from the URL. */
type QueryFilterKey = Exclude<keyof ArchiveFilters, "anyOrgs">;

export const FILTER_PARAM_ALIASES: Record<QueryFilterKey, string[]> = {
  states: ["states", "state"],
  producingOrgs: ["producing_orgs", "producingOrgs", "org"],
  contributingOrgs: ["contributing_orgs", "contributingOrgs"],
  mediaTypes: ["media_types", "mediaTypes", "media"],
  topics: ["topics", "topic", "subjects"],
  genres: ["genres", "genre"],
  collections: ["collections", "collection", "series"],
  date: ["date", "exact_date", "on"],
  yearFrom: ["year_from", "yearFrom", "from"],
  yearTo: ["year_to", "yearTo", "to"],
};

/** Org names contain commas ("KPFA (Radio station : Berkeley, Calif.)"), so those are never comma-split. */
const NO_COMMA_SPLIT = new Set<QueryFilterKey>(["producingOrgs", "contributingOrgs"]);

export const SORTS: SortOrder[] = ["relevance", "newest", "oldest"];

type RawQuery = Record<string, unknown>;

function rawValues(raw: RawQuery, names: string[], splitCommas = true): string[] {
  const out: string[] = [];
  for (const name of names) {
    const v = raw[name];
    if (v == null) continue;
    const items = Array.isArray(v) ? v : [v];
    for (const item of items) {
      if (typeof item !== "string") continue;
      for (const part of splitCommas ? item.split(",") : [item]) {
        const trimmed = part.trim();
        if (trimmed) out.push(trimmed);
      }
    }
  }
  return Array.from(new Set(out));
}

function single(raw: RawQuery, names: string[]): string | undefined {
  return rawValues(raw, names)[0];
}

function year(raw: RawQuery, names: string[]): number | undefined {
  const v = single(raw, names);
  if (v == null) return undefined;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 1000 && n <= 2100 ? n : undefined;
}

export type ParsedQuery = {
  params: SearchParams;
  /** Filters that were sent but dropped or capped, so the API can say so. */
  notices: string[];
};

export function parseSearchQuery(raw: RawQuery): ParsedQuery {
  const notices: string[] = [];
  const filters: ArchiveFilters = {};
  for (const [key, aliases] of Object.entries(FILTER_PARAM_ALIASES) as [QueryFilterKey, string[]][]) {
    if (key === "yearFrom" || key === "yearTo") {
      const y = year(raw, aliases);
      if (y != null) filters[key] = y;
      continue;
    }
    if (key === "date") {
      const d = single(raw, aliases)?.replace(/\//g, "-");
      if (d) {
        if (/^\d{4}(-\d{1,2}(-\d{1,2})?)?$/.test(d)) {
          const [y, m, dd] = d.split("-");
          filters.date = [y, m?.padStart(2, "0"), dd?.padStart(2, "0")].filter(Boolean).join("-");
        } else {
          notices.push("date must look like 1974, 1974-05 or 1974-05-02");
        }
      }
      continue;
    }
    const values = rawValues(raw, aliases, !NO_COMMA_SPLIT.has(key));
    if (values.length) filters[key] = values;
  }
  if (typeof filters.yearFrom === "number" && typeof filters.yearTo === "number" && filters.yearFrom > filters.yearTo) {
    [filters.yearFrom, filters.yearTo] = [filters.yearTo, filters.yearFrom];
    notices.push("year_from was greater than year_to; the two were swapped");
  }

  const qRaw = single(raw, ["q", "query"]);
  const q = qRaw ? qRaw.slice(0, 300) : "";
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length > 8) notices.push("only the first 8 search words were used");

  const pageParsed = parseInt(single(raw, ["page"]) ?? "1", 10);
  const page = Number.isFinite(pageParsed) && pageParsed > 0 ? pageParsed : 1;

  const sizeParsed = parseInt(single(raw, ["page_size", "pageSize", "per_page", "rows"]) ?? "20", 10);
  let pageSize = Number.isFinite(sizeParsed) && sizeParsed > 0 ? sizeParsed : 20;
  if (pageSize > 100) {
    pageSize = 100;
    notices.push("page_size is capped at 100");
  }

  const sortRaw = (single(raw, ["sort"]) ?? "").toLowerCase();
  const sort: SortOrder = (SORTS as string[]).includes(sortRaw) ? (sortRaw as SortOrder) : q ? "relevance" : "newest";
  const match: "all" | "any" = single(raw, ["match"])?.toLowerCase() === "any" ? "any" : "all";

  // Where to look: metadata, transcript text, or both (default, like AAPB's catalog).
  const inRaw = (single(raw, ["in", "fields", "search_in"]) ?? "all").toLowerCase();
  const scopes: TextScope[] = ["all", "metadata", "transcript"];
  let scope: TextScope = "all";
  if ((scopes as string[]).includes(inRaw)) scope = inRaw as TextScope;
  else notices.push("in must be all, metadata or transcript; using all");

  // Meaning search: semantic=1 (or true/yes) ranks by embedding similarity.
  const semRaw = (single(raw, ["semantic", "meaning", "semantic_search"]) ?? "").toLowerCase();
  const semantic = ["1", "true", "yes", "on"].includes(semRaw);
  const minRaw = parseFloat(single(raw, ["min_score", "minScore"]) ?? "");
  const minScore = Number.isFinite(minRaw) && minRaw >= 0 && minRaw <= 1 ? minRaw : undefined;

  return { params: { q, filters, page, pageSize, sort, match, in: scope, semantic, minScore }, notices };
}
