export type FacetKey =
  | "states"
  | "producingOrgs"
  | "contributingOrgs"
  | "mediaTypes"
  | "topics"
  | "genres"
  | "collections";

export type ArchiveFilters = {
  states?: string[];
  producingOrgs?: string[];
  contributingOrgs?: string[];
  /**
   * Internal station filter: the record lists ANY of these org names in any
   * role (producing or contributing). Set by the API from ?stations= or by the
   * /stations/{key} routes; it is not read from the query string directly.
   */
  anyOrgs?: string[];
  mediaTypes?: string[];
  topics?: string[];
  /** AAPB genre vocabulary: News, Interview, Documentary, ... */
  genres?: string[];
  /** Collection or series titles from MODS relatedItem. */
  collections?: string[];
  /** Exact date or prefix: "1974", "1974-05" or "1974-05-02". */
  date?: string;
  yearFrom?: number;
  yearTo?: number;
};

export type SortOrder = "relevance" | "newest" | "oldest";

/** Where query words are looked for: catalog metadata, transcript text, or both. */
export type TextScope = "all" | "metadata" | "transcript";

export type SearchParams = {
  q?: string;
  filters: ArchiveFilters;
  page: number;
  pageSize: number;
  sort: SortOrder;
  /** "all" = every word must match (default); "any" = any word may match, scored. */
  match?: "all" | "any";
  /** Text fields to search. Default "all" = metadata + transcript text. */
  in?: TextScope;
  /** Meaning search: rank by sentence-embedding similarity instead of keywords. */
  semantic?: boolean;
  /** Minimum cosine similarity for semantic hits (0–1, default 0.3). */
  minScore?: number;
};

export type FacetValue = { value: string; count: number };

export type ArchiveListItem = {
  id: string;
  title: string;
  date: string | null;
  year: number | null;
  mediaType: string | null;
  thumbnailUrl: string | null;
  description: string | null;
  producingOrgs: string[];
  states: string[];
  /** Cosine similarity when the result came from semantic search. */
  score?: number | null;
  /** Highlighted transcript passage when a query word matched transcript text. */
  snippet?: string | null;
  matchSource?: "metadata" | "transcript" | "semantic" | "filter";
};

export type ArchiveDetail = ArchiveListItem & {
  datestamp: string | null;
  catalogUrl: string | null;
  holdingInstitution: string | null;
  topics: string[];
  people: string[];
  contributingOrgs: string[];
  genres: string[];
  collections: string[];
  series: string[];
  source: string;
};

export type SearchResponse = {
  total: number;
  page: number;
  pageSize: number;
  tookMs: number;
  results: ArchiveListItem[];
  facets: Record<FacetKey, FacetValue[]>;
  decades: FacetValue[];
  /** Contributing organization -> states, for grouping the facet like AAPB's catalog does. */
  orgStates?: Record<string, string[]>;
  mode: "keyword" | "semantic";
  in: TextScope;
  /** Lowercased query words, for client-side highlighting. */
  highlight: string[];
};

export type CollectionStats = {
  totalRecords: number;
  stations: number;
  states: number;
  topics: number;
  yearMin: number | null;
  yearMax: number | null;
  mediaMix: FacetValue[];
  topStates: FacetValue[];
  topStations: FacetValue[];
  topTopics: FacetValue[];
  topGenres: FacetValue[];
  milwaukeeCount: number;
  wisconsinCount: number;
  lastImport: string | null;
};

export type RecordResponse = {
  record: ArchiveDetail;
  related: ArchiveListItem[];
  /** Transcript-ish text: catalog transcript passages and/or AAPB transcripts. */
  transcript?: {
    sources: { source: "catalog" | "aapb"; chars: number }[];
    chars: number;
    excerpt: string;
  } | null;
};

export type AskResponse = {
  question: string;
  /** Search words the model derived from the question (synonyms, historic phrasing). */
  expandedTerms: string[];
  /** Plain-language answer grounded in matching metadata; null if the model failed. */
  answer: string | null;
  /** Whether the answer came from cache. */
  cached: boolean;
  search: SearchResponse;
};
