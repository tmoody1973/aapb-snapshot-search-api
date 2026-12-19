import { invokeLLM } from "./_core/llm";
import { searchArchive } from "./archive";
import type { ArchiveFilters, ArchiveListItem, AskResponse } from "../shared/archiveTypes";

/**
 * "Ask the archive": a question-answering layer over retrieval.
 *
 * 1. A model rewrites the question into related search words (synonyms, the
 *    words a 1970s cataloger would have used), e.g. "cost of housing" ->
 *    rent, housing, tenants, landlords, eviction.
 * 2. In parallel, the raw question is run through semantic search (embedding
 *    similarity), which finds records about the topic even when none of the
 *    expanded words appear. The two lists are merged.
 * 3. A second model writes a short answer from the top records' metadata only,
 *    citing record numbers. Transcript snippets, when present, are labelled as
 *    such. It never claims to have heard the audio.
 *
 * Answers are cached by question + filters + record count, so repeat questions
 * (and demo runs) cost nothing.
 */

const EXPAND_MODEL = "gpt-5-mini";
const ANSWER_MODEL = "gpt-5-mini";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 300;
const LIMIT_PER_HOUR = 20;

const cache = new Map<string, { at: number; value: AskResponse }>();
const hits = new Map<string, number[]>();

/** Simple per-client budget for the two model calls a question costs. */
export function allowAsk(clientKey: string): boolean {
  const now = Date.now();
  const recent = (hits.get(clientKey) ?? []).filter(t => now - t < 60 * 60 * 1000);
  if (recent.length >= LIMIT_PER_HOUR) return false;
  recent.push(now);
  hits.set(clientKey, recent);
  return true;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map(p => (typeof p === "object" && p && "text" in p ? String((p as { text: string }).text) : "")).join("");
  }
  return "";
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const unfenced = raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(unfenced.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function fallbackTerms(question: string): string[] {
  return (question.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [])
    .filter(t => t.length >= 3 && !STOPWORDS.has(t))
    .slice(0, 8);
}

const STOPWORDS = new Set(["the", "and", "was", "were", "what", "who", "how", "did", "does", "say", "saying", "about", "for", "with", "are", "any", "from", "have", "has", "this", "that", "there", "their", "when", "where", "why", "into", "over", "than", "then", "them", "they"]);

const EXPAND_SCHEMA = {
  name: "archive_query_terms",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["terms", "dateFrom", "dateTo"],
    properties: {
      terms: {
        type: "array",
        minItems: 2,
        maxItems: 8,
        description: "Lowercase single words or hyphenated words to search for. Include synonyms and words a 1950-2000 era cataloger would use.",
        items: { type: "string", pattern: "^[a-z0-9'-]{2,24}$" },
      },
      dateFrom: { type: ["integer", "null"], description: "Start year if the question implies a period, else null." },
      dateTo: { type: ["integer", "null"], description: "End year if the question implies a period, else null." },
    },
  },
} as const;

async function expandQuestion(question: string, place?: string): Promise<{ terms: string[]; dateFrom?: number; dateTo?: number }> {
  try {
    const result = await invokeLLM({
      model: EXPAND_MODEL,
      max_tokens: 2000,
      reasoning: { effort: "minimal" },
      responseFormat: { type: "json_schema", json_schema: EXPAND_SCHEMA },
      messages: [
        {
          role: "system",
          content:
            "You turn questions about US public radio and television history into search words for a catalog index that matches the START of words in titles, descriptions and subject headings (a 1970s public TV catalog record, for example: 'Rent control', 'Busing -- Wisconsin -- Milwaukee'). " +
            "Use plain vocabulary from that era; avoid modern jargon. Always include synonyms, not just the words the user typed: " +
            "for 'housing costs' use rent, rents, landlord, tenants, housing; for 'immigration' use immigrants, migrants, aliens; for 'school integration' use busing, desegregation, segregation, schools. " +
            "Leave out question words and generic words like costs, issues, problems, things. " +
            (place ? `The user is focused on ${place}; include "${place}" only if the question is about that place.` : "") +
            " Set dateFrom/dateTo only when the question names or implies a period.",
        },
        { role: "user", content: question },
      ],
    });
    const parsed = parseJsonObject(textOf(result.choices?.[0]?.message?.content));
    const terms = Array.isArray(parsed?.terms)
      ? (parsed!.terms as unknown[])
          .map(t => String(t).toLowerCase().replace(/[^a-z0-9'-]/g, ""))
          .filter(t => t.length >= 2 && !t.includes("--"))
          .slice(0, 8)
      : [];
    if (terms.length < 2) return { terms: fallbackTerms(question) };
    const yr = (v: unknown) => (typeof v === "number" && v > 1800 && v < 2100 ? v : undefined);
    return { terms, dateFrom: yr(parsed?.dateFrom), dateTo: yr(parsed?.dateTo) };
  } catch (error) {
    console.warn("[ask] expansion failed, falling back to question words:", (error as Error).message);
    return { terms: fallbackTerms(question) };
  }
}

function describe(n: number, r: ArchiveListItem): string {
  const bits = [
    `${n}. "${r.title || "Untitled"}"`,
    r.year ? `(${r.year})` : "",
    r.mediaType ? `- ${r.mediaType}` : "",
    r.producingOrgs[0] ? `- ${r.producingOrgs[0]}` : "",
    r.states.length ? `- ${r.states.slice(0, 2).join(", ")}` : "",
    r.description ? `: ${r.description.slice(0, 280)}` : "",
    r.snippet ? ` Transcript snippet: "${r.snippet}"` : "",
    r.score ? ` (semantic similarity ${r.score})` : "",
  ];
  return bits.filter(Boolean).join(" ");
}

async function writeAnswer(question: string, results: ArchiveListItem[], total: number): Promise<string | null> {
  if (!results.length) return null;
  try {
    const result = await invokeLLM({
      model: ANSWER_MODEL,
      max_tokens: 2500,
      reasoning: { effort: "minimal" },
      messages: [
        {
          role: "system",
          content:
            "You are a plain-spoken archivist for the American Archive of Public Broadcasting (AAPB). Answer the question using ONLY the numbered catalog records below. " +
            "Each record is metadata (title, year, station, description); you have not heard or watched the audio/video. " +
            "Some records include a 'Transcript snippet' - a short passage of the broadcast's transcript that contains a query word; quote it briefly when it helps. " +
            "Write 3-5 short sentences: what the archive holds on this question, when, by which stations, and what a listener or reporter could expect. " +
            "Cite records like [1], [2]. If the records only partly fit, say so plainly. Never invent titles, people or facts that are not in the records.",
        },
        {
          role: "user",
          content: `Question: ${question}\n\n${results.length} of ${total} matching records:\n${results.map((r, i) => describe(i + 1, r)).join("\n")}`,
        },
      ],
    });
    const text = textOf(result.choices?.[0]?.message?.content).trim();
    return text || null;
  } catch (error) {
    console.warn("[ask] answer failed:", (error as Error).message);
    return null;
  }
}

function cacheKey(question: string, filters: ArchiveFilters): string {
  return `${question.trim().slice(0, 300).toLowerCase()}|${JSON.stringify(filters)}`;
}

export function isAskCached(question: string, filters: ArchiveFilters = {}): boolean {
  const hit = cache.get(cacheKey(question, filters));
  return !!hit && Date.now() - hit.at < CACHE_TTL_MS;
}

export async function askArchive(question: string, filters: ArchiveFilters = {}): Promise<AskResponse> {
  const q = question.trim().slice(0, 300);
  const key = cacheKey(q, filters);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...hit.value, cached: true };

  const expanded = await expandQuestion(q);
  const merged: ArchiveFilters = {
    ...filters,
    yearFrom: filters.yearFrom ?? expanded.dateFrom,
    yearTo: filters.yearTo ?? expanded.dateTo,
  };
  const [keyword, semantic] = await Promise.all([
    searchArchive({
      q: expanded.terms.join(" "),
      filters: merged,
      page: 1,
      pageSize: 20,
      sort: "relevance",
      match: "any",
    }),
    searchArchive({ q, filters: merged, page: 1, pageSize: 8, sort: "relevance", semantic: true, minScore: 0.35 }).catch(
      (error: Error) => {
        console.warn("[ask] semantic retrieval unavailable:", error.message);
        return null;
      }
    ),
  ]);
  const seen = new Set(keyword.results.map(r => r.id));
  const extra = (semantic?.results ?? []).filter(r => !seen.has(r.id)).slice(0, 6);
  const search = { ...keyword, results: [...keyword.results, ...extra].slice(0, 20) };
  const answer = await writeAnswer(q, search.results.slice(0, 10), search.total);
  const value: AskResponse = { question: q, expandedTerms: expanded.terms, answer, cached: false, search };

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), value });
  return value;
}
