import { keepPreviousData } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Loader2, Search as SearchIcon, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { trpc } from "@/lib/trpc";
import SiteLayout from "@/components/SiteLayout";
import { FacetSection, SearchBox } from "@/components/Facets";
import { RecordCard } from "@/components/RecordCard";
import {
  FILTER_PARAMS,
  buildSearchUrl,
  decadeToYears,
  parseSearchParams,
  plural,
  toggleValue,
  type ListFilterKey,
  type SearchState,
} from "@/lib/format";
import type { AskResponse } from "@shared/archiveTypes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const PAGE_SIZE = 20;

function DateFilter({ value, onApply }: { value?: string; onApply: (date?: string) => void }) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  const valid = draft === "" || /^\d{4}(-\d{1,2}(-\d{1,2})?)?$/.test(draft);
  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const [y, m, dd] = draft.split("-");
    onApply(draft ? [y, m?.padStart(2, "0"), dd?.padStart(2, "0")].filter(Boolean).join("-") : undefined);
  };
  return (
    <section className="py-4 border-b border-border">
      <h3 className="ledger-label mb-2.5">Exact date</h3>
      <form onSubmit={apply} className="flex gap-1.5">
        <Input
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder="1974 or 1974-05-02"
          aria-label="Exact date or month"
          className={`h-8 text-sm bg-card rounded-[3px] ${valid ? "" : "border-destructive"}`}
        />
        <Button type="submit" size="sm" variant="outline" className="h-8 rounded-[3px] bg-card" disabled={!valid}>Set</Button>
      </form>
      <p className="text-[0.7rem] text-muted-foreground mt-1.5">Year, month (1974-05) or day (1974-05-02).</p>
    </section>
  );
}

function AskCard({
  ask,
  onTerm,
}: {
  ask: { data?: AskResponse; isPending: boolean; isError: boolean; error: { message: string } | null };
  onTerm: (term: string) => void;
}) {
  const { data } = ask;
  if (ask.isPending) {
    return (
      <div className="mb-6 bg-card border-2 border-rust rounded-[3px] p-5 flex items-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin text-rust" />
        <div>
          <p className="font-medium">Reading the catalog for you…</p>
          <p className="text-sm text-muted-foreground">Turning your question into search words, then matching records and writing a short answer.</p>
        </div>
      </div>
    );
  }
  if (ask.isError) {
    return (
      <div className="mb-6 bg-card border border-destructive/40 rounded-[3px] p-4 text-sm">
        Ask mode failed: {ask.error?.message}. Plain search still works.
      </div>
    );
  }
  if (!data) return null;
  return (
    <div className="mb-6 bg-card border-2 border-rust rounded-[3px]">
      <div className="px-5 py-3 border-b border-border flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-rust" />
        <span className="ledger-label !text-ink">What the archive holds</span>
        {data.cached && <span className="text-[0.65rem] text-muted-foreground ml-auto">cached</span>}
      </div>
      <div className="px-5 py-4">
        <p className="text-[1.02rem] leading-relaxed whitespace-pre-line">
          {data.answer ?? `No answer was written, but ${plural(data.search.total, "record")} match the expanded terms below.`}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="ledger-label mr-1">Searched for</span>
          {data.expandedTerms.map(t => (
            <button key={t} type="button" onClick={() => onTerm(t)} className="text-xs border border-ink/30 rounded-full px-2.5 py-0.5 hover:bg-ink hover:text-paper">
              {t}
            </button>
          ))}
        </div>
        <p className="text-[0.7rem] text-muted-foreground mt-3">
          Written by a model from catalog metadata only — not from the audio or video. Check the records before quoting them.
        </p>
      </div>
    </div>
  );
}

export default function SearchPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const state = useMemo(() => parseSearchParams(search), [search]);
  const update = (patch: Partial<SearchState>) => {
    const next: SearchState = {
      q: patch.q ?? state.q,
      filters: patch.filters ?? state.filters,
      sort: patch.sort ?? state.sort,
      page: patch.page ?? 1,
      mode: patch.mode ?? state.mode,
      in: patch.in ?? state.in,
    };
    navigate(buildSearchUrl(next));
  };

  const query = trpc.archive.search.useQuery(
    {
      q: state.q,
      filters: state.filters,
      page: state.page,
      pageSize: PAGE_SIZE,
      sort: state.sort,
      in: state.in,
      semantic: state.mode === "meaning",
    },
    { placeholderData: keepPreviousData }
  );
  const data = query.data;

  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [draft, setDraft] = useState(state.q);
  useEffect(() => setDraft(state.q), [state.q]);
  const ask = trpc.archive.ask.useMutation();
  const askView = {
    data: askedQuestion ? ask.data : undefined,
    isPending: ask.isPending,
    isError: ask.isError,
    error: (ask.error as { message: string } | null) ?? null,
  };
  const runAsk = (e: FormEvent) => {
    e.preventDefault();
    const question = draft.trim();
    if (question.length < 3) return;
    ask.mutate({ question, filters: state.filters });
    setAskedQuestion(question);
  };

  useEffect(() => {
    if (state.page > 1) window.scrollTo({ top: 0, behavior: "smooth" });
  }, [state.page, search]);

  const toggle = (key: ListFilterKey) => (value: string) =>
    update({ filters: { ...state.filters, [key]: toggleValue(state.filters[key], value) } });

  const toggleDecade = (decade: string) => {
    const years = decadeToYears(decade);
    if (!years) return;
    const active = state.filters.yearFrom === years.yearFrom && state.filters.yearTo === years.yearTo;
    update({ filters: { ...state.filters, yearFrom: active ? undefined : years.yearFrom, yearTo: active ? undefined : years.yearTo } });
  };

  const activeChips: { label: string; remove: () => void }[] = [];
  for (const { key, label } of FILTER_PARAMS) {
    for (const v of state.filters[key] ?? []) {
      activeChips.push({ label: `${label}: ${v}`, remove: () => toggle(key)(v) });
    }
  }
  if (state.filters.date) {
    activeChips.push({ label: `Date: ${state.filters.date}`, remove: () => update({ filters: { ...state.filters, date: undefined } }) });
  }
  if (state.filters.yearFrom != null || state.filters.yearTo != null) {
    activeChips.push({
      label: `Years: ${state.filters.yearFrom ?? "…"}–${state.filters.yearTo ?? "…"}`,
      remove: () => update({ filters: { ...state.filters, yearFrom: undefined, yearTo: undefined } }),
    });
  }

  const showing = askedQuestion && ask.data ? ask.data.search : data;
  const total = showing?.total ?? 0;
  const pageSize = data?.pageSize ?? PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const facets = data?.facets;

  return (
    <SiteLayout>
      <section className="border-b border-border bg-card">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <h1 className="text-3xl sm:text-4xl font-semibold">
            {askedQuestion ? <>Asked: “{askedQuestion}”</> : state.q ? <>Results for “{state.q}”</> : "Browse the archive"}
          </h1>
          <div className="mt-5 max-w-3xl">
            <SearchBox initial={state.q} onSubmit={q => { setAskedQuestion(null); ask.reset(); update({ q }); }} />
          </div>
          <form onSubmit={runAsk} className="mt-3 max-w-3xl flex flex-col sm:flex-row gap-2">
            <Input
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder="Ask in plain words: how did public radio cover rent control?"
              aria-label="Ask the archive a question"
              className="h-10 bg-background border-rust/50 rounded-[3px]"
            />
            <Button type="submit" disabled={ask.isPending || draft.trim().length < 3} className="bg-ink hover:bg-ink/90 text-paper rounded-[3px] h-10">
              <Sparkles className="h-4 w-4 mr-1.5" /> Ask
            </Button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground max-w-3xl">
            Ask uses an AI model to add related search words (rent, landlord, tenants…) and writes a short answer from the records. Filters on the left apply to both.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <div className="inline-flex border border-ink/35 rounded-[3px] bg-background overflow-hidden text-sm" role="group" aria-label="Match mode">
              <button
                type="button"
                aria-pressed={state.mode === "words"}
                onClick={() => update({ mode: "words" })}
                className={`px-3 h-8 ${state.mode === "words" ? "bg-ink text-paper" : "hover:bg-paper-deep"}`}
              >
                Word match
              </button>
              <button
                type="button"
                aria-pressed={state.mode === "meaning"}
                onClick={() => update({ mode: "meaning" })}
                className={`px-3 h-8 inline-flex items-center gap-1.5 border-l border-ink/35 ${state.mode === "meaning" ? "bg-rust text-paper" : "hover:bg-paper-deep"}`}
              >
                <Sparkles className="h-3.5 w-3.5" /> Meaning match
              </button>
            </div>
            {state.mode === "words" && (
              <label className="inline-flex items-center gap-2 text-sm">
                <span className="text-ink/70">Look in</span>
                <select
                  value={state.in}
                  onChange={e => update({ in: e.target.value as SearchState["in"] })}
                  className="h-8 bg-background border border-ink/35 rounded-[3px] px-2 text-sm"
                  aria-label="Where to look for the words"
                >
                  <option value="all">Catalog text and transcripts</option>
                  <option value="metadata">Catalog text only</option>
                  <option value="transcript">Transcripts only</option>
                </select>
              </label>
            )}
            <span className="text-xs text-muted-foreground max-w-md">
              {state.mode === "meaning"
                ? "Meaning match compares your words with an AI-built map of what every record is about, so it finds records that never use your words. Totals count the 1,000 closest records."
                : "Word match looks for each word at the start of a word in titles, descriptions and subjects — and, by default, in transcript text too."}
            </span>
          </div>
          <div className="mt-4 text-sm text-muted-foreground">
            {query.isLoading && "Searching…"}
            {data && (
              <>
                {state.mode === "meaning" && data.mode === "semantic" && state.q && <span className="mr-1.5">≈</span>}
                {plural(total, "record")}
                {total > 0 && <> · page {state.page} of {pages.toLocaleString("en-US")}</>}
                {data.tookMs != null && <span className="hidden sm:inline"> · {(data.tookMs / 1000).toFixed(2)}s</span>}
              </>
            )}
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 grid gap-8 lg:grid-cols-[250px_1fr]">
        <aside className="lg:sticky lg:top-20 lg:self-start lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
          <div className="flex items-center gap-2 mb-2">
            <SlidersHorizontal className="h-4 w-4 text-rust" />
            <span className="font-display font-semibold">Refine</span>
          </div>
          <DateFilter value={state.filters.date} onApply={date => update({ filters: { ...state.filters, date } })} />
          {!facets && <div className="space-y-3 pt-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 bg-paper-deep/60 rounded animate-pulse" />)}</div>}
          {facets && (
            <>
              <FacetSection title="Decade" values={data?.decades ?? []} selected={
                state.filters.yearFrom != null && state.filters.yearTo === state.filters.yearFrom + 9 ? [`${state.filters.yearFrom}s`] : []
              } onToggle={toggleDecade} limit={12} />
              <FacetSection title="Media" values={facets.mediaTypes} selected={state.filters.mediaTypes ?? []} onToggle={toggle("mediaTypes")} />
              <FacetSection title="Genre" values={facets.genres} selected={state.filters.genres ?? []} onToggle={toggle("genres")} />
              <FacetSection title="State" values={facets.states} selected={state.filters.states ?? []} onToggle={toggle("states")} />
              <FacetSection title="Producing station" values={facets.producingOrgs} selected={state.filters.producingOrgs ?? []} onToggle={toggle("producingOrgs")} />
              <FacetSection
                title="Contributing organization"
                values={facets.contributingOrgs}
                selected={state.filters.contributingOrgs ?? []}
                onToggle={toggle("contributingOrgs")}
                limit={8}
                groups={data?.orgStates}
                unknownGroup="Other or unknown"
                onGroupClick={toggle("states")}
                activeGroups={state.filters.states ?? []}
              />
              <FacetSection title="Topic" values={facets.topics} selected={state.filters.topics ?? []} onToggle={toggle("topics")} />
              <FacetSection title="Collection or series" values={facets.collections} selected={state.filters.collections ?? []} onToggle={toggle("collections")} limit={6} />
            </>
          )}
        </aside>

        <div>
          <AskCard ask={askView} onTerm={t => { setAskedQuestion(null); ask.reset(); update({ q: t }); }} />

          <div className="flex flex-wrap items-center gap-2 mb-5">
            <div className="flex-1 flex flex-wrap gap-2 min-w-0">
              {activeChips.map(c => (
                <button
                  key={c.label}
                  type="button"
                  onClick={c.remove}
                  className="inline-flex items-center gap-1.5 bg-rust text-paper text-xs rounded-full pl-3 pr-2 py-1 hover:bg-rust/90"
                >
                  <span className="max-w-[220px] truncate">{c.label}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
              {activeChips.length > 1 && (
                <button
                  type="button"
                  onClick={() => update({ filters: {}, q: state.q })}
                  className="text-xs text-ink/70 hover:text-rust px-2 py-1"
                >
                  Clear all
                </button>
              )}
            </div>
            <Select value={state.sort} onValueChange={v => update({ sort: v as SearchState["sort"] })}>
              <SelectTrigger className="h-9 w-[170px] bg-card rounded-[3px]" aria-label="Sort results">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="relevance">Most relevant</SelectItem>
                <SelectItem value="newest">Newest first</SelectItem>
                <SelectItem value="oldest">Oldest first</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {query.isError && (
            <div className="bg-card border border-destructive/40 rounded-[3px] p-6">
              <p className="font-medium">The search failed.</p>
              <p className="text-sm text-muted-foreground mt-1">{query.error.message}</p>
              <Button variant="outline" className="mt-3" onClick={() => query.refetch()}>Try again</Button>
            </div>
          )}

          {data && !askedQuestion && data.total === 0 && (
            <div className="bg-card border border-border rounded-[3px] p-10 text-center">
              <p className="font-display text-xl font-semibold">Nothing in the archive matches yet.</p>
              <p className="text-muted-foreground mt-2">
                Try a broader word, drop a filter, or ask the archive a question in plain words.
              </p>
            </div>
          )}

          <div className={`space-y-3 transition-opacity ${query.isFetching && !askedQuestion ? "opacity-60" : ""}`}>
            {showing?.results.map(item => <RecordCard key={item.id} item={item} highlight={showing.highlight ?? []} />)}
          </div>

          {!askedQuestion && pages > 1 && (
            <nav className="flex items-center justify-between mt-8 pt-5 border-t-2 border-ink" aria-label="Pagination">
              <Button
                variant="outline"
                className="rounded-[3px] bg-card"
                disabled={state.page <= 1}
                onClick={() => update({ page: state.page - 1 })}
              >
                <ChevronLeft className="h-4 w-4 mr-1" /> Previous
              </Button>
              <span className="text-sm tabular-nums">Page {state.page} of {pages.toLocaleString("en-US")}</span>
              <Button
                variant="outline"
                className="rounded-[3px] bg-card"
                disabled={state.page >= pages}
                onClick={() => update({ page: state.page + 1 })}
              >
                Next <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </nav>
          )}
          {askedQuestion && ask.data && (
            <button
              type="button"
              onClick={() => { setAskedQuestion(null); ask.reset(); }}
              className="mt-8 inline-flex items-center gap-1.5 text-sm text-ink/70 hover:text-rust"
            >
              <SearchIcon className="h-4 w-4" /> Back to plain search
            </button>
          )}
        </div>
      </div>
    </SiteLayout>
  );
}
