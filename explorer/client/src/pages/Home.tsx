import { Link, useLocation } from "wouter";
import { ArrowRight, Film, Headphones } from "lucide-react";
import { trpc } from "@/lib/trpc";
import SiteLayout from "@/components/SiteLayout";
import { SearchBox } from "@/components/Facets";
import { RecordCard } from "@/components/RecordCard";
import { HERO_IMAGE, buildSearchUrl, decadeToYears, plural } from "@/lib/format";
import type { FacetValue } from "@shared/archiveTypes";

function StatCell({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="px-5 py-4 border-l-2 border-ink first:border-l-0">
      <div className="ledger-label">{label}</div>
      <div className="font-display text-3xl font-semibold mt-1 tabular-nums">{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

function Chip({ href, children, count }: { href: string; children: string; count?: number }) {
  return (
    <Link
      href={href}
      className="inline-flex items-baseline gap-1.5 border border-ink/35 rounded-full px-3 py-1 text-sm hover:bg-ink hover:text-paper transition-colors"
    >
      <span>{children}</span>
      {count != null && <span className="text-xs opacity-60 tabular-nums">{count}</span>}
    </Link>
  );
}

function Decades({ decades }: { decades: FacetValue[] }) {
  const max = Math.max(...decades.map(d => d.count), 1);
  return (
    <div className="flex items-end gap-1 sm:gap-1.5 h-40">
      {decades.map(d => {
        const years = decadeToYears(d.value);
        return (
          <Link
            key={d.value}
            href={years ? buildSearchUrl({ filters: years }) : "/search"}
            className="group flex-1 flex flex-col items-center gap-1.5 min-w-0"
            title={`${plural(d.count, "record")} from the ${d.value}`}
          >
            <span className="text-[0.65rem] tabular-nums text-muted-foreground group-hover:text-rust">{d.count}</span>
            <span
              className="w-full bg-ink/80 group-hover:bg-rust transition-colors rounded-t-[2px]"
              style={{ height: `${Math.max(6, (d.count / max) * 120)}px` }}
            />
            <span className="text-[0.65rem] sm:text-xs tabular-nums text-ink/70 group-hover:text-rust">{d.value.slice(2)}</span>
          </Link>
        );
      })}
    </div>
  );
}

export default function Home() {
  const [, navigate] = useLocation();
  const stats = trpc.archive.stats.useQuery();
  const featured = trpc.archive.featured.useQuery();
  const allDecades = trpc.archive.search.useQuery(
    { q: "", filters: {}, page: 1, pageSize: 1, sort: "newest" },
    { select: data => data.decades }
  );

  const s = stats.data;
  const go = (q: string) => navigate(buildSearchUrl({ q }));

  return (
    <SiteLayout>
      {/* Hero */}
      <section className="ledger-grid border-b-2 border-ink">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid gap-10 lg:grid-cols-[1.1fr_0.9fr] items-center py-12 lg:py-20">
          <div>
            <p className="ledger-label mb-4 text-rust">American Archive of Public Broadcasting · snapshot index</p>
            <h1 className="text-4xl sm:text-5xl lg:text-[3.4rem] font-semibold leading-[1.05] text-ink">
              Search sixty years of public broadcasting.
            </h1>
            <p className="mt-5 text-lg text-ink/80 max-w-xl leading-relaxed">
              {s ? plural(s.totalRecords, "program") : "Thousands of programs"} from{" "}
              {s ? plural(s.stations, "station") : "local stations"} across {s ? plural(s.states, "state") : "the states"} —
              searched by word, station, state, year and topic. What was Milwaukee talking about in 1974?
            </p>
            <div className="mt-7 max-w-xl">
              <SearchBox size="lg" onSubmit={go} />
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Chip href={buildSearchUrl({ q: "milwaukee" })} count={s?.milwaukeeCount}>Milwaukee</Chip>
              <Chip href={buildSearchUrl({ filters: { states: ["Wisconsin"] } })} count={s?.wisconsinCount}>Wisconsin</Chip>
              <Chip href={buildSearchUrl({ filters: { mediaTypes: ["Sound"] } })} count={s?.mediaMix.find(m => m.value === "Sound")?.count}>Radio</Chip>
              <Chip href={buildSearchUrl({ filters: { mediaTypes: ["Moving Image"] } })} count={s?.mediaMix.find(m => m.value === "Moving Image")?.count}>Television</Chip>
              <Chip href={buildSearchUrl({ q: "rent" })}>Rent</Chip>
              <Chip href={buildSearchUrl({ q: "busing" })}>Busing</Chip>
            </div>
          </div>
          <div className="relative">
            <div className="absolute -inset-3 border-2 border-ink rounded-[3px] translate-x-3 translate-y-3" aria-hidden="true" />
            <img
              src={HERO_IMAGE}
              alt="An illustrated stack of film reels with a strip of rust-red film leader"
              className="relative w-full aspect-[4/3] object-cover rounded-[3px] border-2 border-ink"
            />
            <p className="relative mt-3 text-xs text-muted-foreground italic">
              An imagined stack of reels, in the spirit of the stations that made these recordings.
            </p>
          </div>
        </div>
      </section>

      {/* Stats ledger */}
      <section className="border-b border-border bg-card">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-2 md:grid-cols-4">
          <StatCell label="Programs indexed" value={s ? s.totalRecords.toLocaleString("en-US") : "—"} sub="metadata records" />
          <StatCell label="Stations" value={s ? s.stations.toLocaleString("en-US") : "—"} sub="producing organizations" />
          <StatCell label="Years" value={s ? `${s.yearMin}–${s.yearMax}` : "—"} sub="earliest to latest" />
          <StatCell label="Topics" value={s ? s.topics.toLocaleString("en-US") : "—"} sub="distinct subjects" />
        </div>
      </section>

      {/* Milwaukee + Wisconsin */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="ledger-label text-rust">Home turf</p>
            <h2 className="text-3xl font-semibold mt-1">Milwaukee in the archive</h2>
            <p className="text-muted-foreground mt-1 max-w-xl">
              Every program whose title, description or subjects mention Milwaukee.
            </p>
          </div>
          <Link href={buildSearchUrl({ q: "milwaukee" })} className="text-sm font-medium text-rust hover:underline flex items-center gap-1">
            All {featured.data?.milwaukee.total ?? s?.milwaukeeCount ?? ""} records <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-6 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {featured.isLoading && Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 bg-paper-deep/60 rounded-[3px] animate-pulse" />
          ))}
          {featured.data?.milwaukee.results.map(item => <RecordCard key={item.id} item={item} />)}
          {featured.data && featured.data.milwaukee.total === 0 && (
            <p className="text-muted-foreground">No Milwaukee records in this snapshot yet.</p>
          )}
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="ledger-label text-rust">Around the state</p>
            <h2 className="text-3xl font-semibold mt-1">Wisconsin on tape</h2>
            <p className="text-muted-foreground mt-1 max-w-xl">
              Programs held in or produced in Wisconsin, including local station holdings.
            </p>
          </div>
          <Link href={buildSearchUrl({ filters: { states: ["Wisconsin"] } })} className="text-sm font-medium text-rust hover:underline flex items-center gap-1">
            All {featured.data?.wisconsin.total ?? s?.wisconsinCount ?? ""} records <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-6 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {featured.isLoading && Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 bg-paper-deep/60 rounded-[3px] animate-pulse" />
          ))}
          {featured.data?.wisconsin.results.map(item => <RecordCard key={item.id} item={item} />)}
        </div>
      </section>

      {/* Decades + side panels */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-16 grid gap-10 lg:grid-cols-[1.5fr_1fr]">
        <div>
          <p className="ledger-label text-rust">By decade</p>
          <h2 className="text-3xl font-semibold mt-1">Sixty years, at a glance</h2>
          <p className="text-muted-foreground mt-1">Click a decade to jump into it.</p>
          <div className="mt-6 bg-card border border-border rounded-[3px] p-5">
            {allDecades.data ? <Decades decades={allDecades.data} /> : <div className="h-40 animate-pulse bg-paper-deep/60 rounded" />}
          </div>
        </div>
        <div className="space-y-6">
          {s && s.topGenres.length > 0 && (
            <div className="bg-card border border-border rounded-[3px] p-5">
              <h3 className="ledger-label mb-3">Genres</h3>
              <div className="flex flex-wrap gap-2">
                {s.topGenres.slice(0, 8).map(g => (
                  <Chip key={g.value} href={buildSearchUrl({ filters: { genres: [g.value] } })} count={g.count}>{g.value}</Chip>
                ))}
              </div>
            </div>
          )}
          <div className="bg-card border border-border rounded-[3px] p-5">
            <h3 className="ledger-label mb-3">Top topics</h3>
            <div className="flex flex-wrap gap-2">
              {(s?.topTopics ?? []).map(t => (
                <Chip key={t.value} href={buildSearchUrl({ filters: { topics: [t.value] } })} count={t.count}>{t.value}</Chip>
              ))}
            </div>
          </div>
          <div className="bg-card border border-border rounded-[3px] p-5">
            <h3 className="ledger-label mb-3">Busiest stations</h3>
            <ul className="space-y-2">
              {(s?.topStations ?? []).slice(0, 6).map(t => (
                <li key={t.value}>
                  <Link href={buildSearchUrl({ filters: { producingOrgs: [t.value] } })} className="flex items-baseline justify-between gap-3 text-sm hover:text-rust">
                    <span className="truncate">{t.value}</span>
                    <span className="tabular-nums text-muted-foreground">{t.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-card border border-border rounded-[3px] p-5 flex items-center gap-6">
            <div className="flex items-center gap-2"><Headphones className="h-5 w-5 text-rust" /><span className="text-sm">Sound <b className="tabular-nums">{s?.mediaMix.find(m => m.value === "Sound")?.count ?? "—"}</b></span></div>
            <div className="flex items-center gap-2"><Film className="h-5 w-5 text-rust" /><span className="text-sm">Moving image <b className="tabular-nums">{s?.mediaMix.find(m => m.value === "Moving Image")?.count ?? "—"}</b></span></div>
          </div>
        </div>
      </section>

      {/* API callout */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-16">
        <div className="bg-ink text-paper rounded-[3px] p-6 sm:p-8 grid gap-6 md:grid-cols-[1fr_auto] items-center">
          <div>
            <p className="ledger-label !text-paper/60">For builders</p>
            <h2 className="text-2xl font-semibold mt-1">The same search, as an open JSON API</h2>
            <p className="text-paper/75 mt-2 max-w-2xl">
              CORS-open, no key. Facets, paging and record lookup — ready to power a Forge panel, a Rovo agent or a notebook.
            </p>
            <pre className="mt-4 text-xs sm:text-sm bg-black/25 rounded-[3px] p-3 overflow-x-auto"><code>{`curl "${window.location.origin}/api/v1/search?q=milwaukee&states=Wisconsin"`}</code></pre>
          </div>
          <Link href="/api" className="inline-flex items-center gap-2 bg-rust text-paper px-5 py-3 rounded-[3px] font-medium hover:bg-rust/90 transition-colors">
            API docs <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
    </SiteLayout>
  );
}
