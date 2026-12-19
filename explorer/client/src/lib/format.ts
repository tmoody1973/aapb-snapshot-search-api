import type { ArchiveFilters, ArchiveListItem, TextScope } from "@shared/archiveTypes";

export type SearchState = {
  q: string;
  filters: ArchiveFilters;
  sort: "relevance" | "newest" | "oldest";
  page: number;
  /** "words" = word-boundary keyword match; "meaning" = embedding similarity. */
  mode: "words" | "meaning";
  /** Keyword text to search: catalog metadata, transcripts, or both. */
  in: TextScope;
};

/** Filters that hold string lists (yearFrom/yearTo are numbers and handled separately). */
export type ListFilterKey = "states" | "producingOrgs" | "contributingOrgs" | "mediaTypes" | "topics" | "genres" | "collections";

export const FILTER_PARAMS: { key: ListFilterKey; param: string; label: string }[] = [
  { key: "states", param: "states", label: "State" },
  { key: "producingOrgs", param: "producingOrgs", label: "Producing station" },
  { key: "contributingOrgs", param: "contributingOrgs", label: "Contributing station" },
  { key: "mediaTypes", param: "mediaTypes", label: "Media" },
  { key: "topics", param: "topics", label: "Topic" },
  { key: "genres", param: "genres", label: "Genre" },
  { key: "collections", param: "collections", label: "Collection" },
];

export function parseSearchParams(search: string): SearchState {
  const sp = new URLSearchParams(search);
  // Values arrive as repeated params (?states=A&states=B); states and media
  // also accept commas, but station names contain commas so orgs never split.
  const list = (name: string, splitCommas = true) => {
    const raw = sp.getAll(name).flatMap(v => (splitCommas ? v.split(",") : [v]));
    const out = raw.map(v => v.trim()).filter(Boolean);
    return out.length ? Array.from(new Set(out)) : undefined;
  };
  const int = (name: string) => {
    const n = parseInt(sp.get(name) ?? "", 10);
    return Number.isFinite(n) ? n : undefined;
  };
  const sortRaw = sp.get("sort");
  const q = sp.get("q") ?? "";
  return {
    q,
    filters: {
      states: list("states"),
      producingOrgs: list("producingOrgs", false),
      contributingOrgs: list("contributingOrgs", false),
      mediaTypes: list("mediaTypes"),
      topics: list("topics"),
      genres: list("genres"),
      collections: list("collections"),
      date: sp.get("date") && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(sp.get("date")!) ? sp.get("date")! : undefined,
      yearFrom: int("yearFrom"),
      yearTo: int("yearTo"),
    },
    sort: sortRaw === "newest" || sortRaw === "oldest" ? sortRaw : q ? "relevance" : "newest",
    page: int("page") ?? 1,
    mode: sp.get("mode") === "meaning" ? "meaning" : "words",
    in: sp.get("in") === "transcript" || sp.get("in") === "metadata" ? (sp.get("in") as TextScope) : "all",
  };
}

export function buildSearchUrl(state: Partial<SearchState>, base = "/search"): string {
  const sp = new URLSearchParams();
  if (state.q) sp.set("q", state.q);
  const f = state.filters ?? {};
  for (const { key, param } of FILTER_PARAMS) {
    const v = f[key];
    if (Array.isArray(v)) for (const item of v) sp.append(param, item);
  }
  if (f.date) sp.set("date", f.date);
  if (typeof f.yearFrom === "number") sp.set("yearFrom", String(f.yearFrom));
  if (typeof f.yearTo === "number") sp.set("yearTo", String(f.yearTo));
  if (state.sort && state.sort !== "relevance") sp.set("sort", state.sort);
  if (state.page && state.page > 1) sp.set("page", String(state.page));
  if (state.mode === "meaning") sp.set("mode", "meaning");
  if (state.in && state.in !== "all") sp.set("in", state.in);
  const qs = sp.toString();
  return qs ? `${base}?${qs}` : base;
}

export function recordHref(id: string) {
  return `/record/${encodeURIComponent(id)}`;
}

export function aapbCatalogUrl(id: string) {
  return `https://americanarchive.org/catalog/${id}`;
}

export function mediaLabel(mediaType: string | null | undefined) {
  if (!mediaType) return "Unspecified";
  return mediaType;
}

export function formatDate(item: Pick<ArchiveListItem, "date" | "year">) {
  if (item.year) return String(item.year);
  if (item.date) return item.date.slice(0, 4);
  return "Undated";
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/** Decade facet values look like "1970s"; convert to year range. */
export function decadeToYears(decade: string): { yearFrom: number; yearTo: number } | null {
  const y = parseInt(decade, 10);
  if (!Number.isFinite(y)) return null;
  return { yearFrom: y, yearTo: y + 9 };
}

export function toggleValue<T>(list: T[] | undefined, value: T): T[] | undefined {
  const cur = list ?? [];
  const next = cur.includes(value) ? cur.filter(v => v !== value) : [...cur, value];
  return next.length ? next : undefined;
}

export const HERO_IMAGE =
  "/images/hero.webp";
