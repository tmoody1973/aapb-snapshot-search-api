import { ArrowLeft, ExternalLink } from "lucide-react";
import { Link, useParams } from "wouter";
import { trpc } from "@/lib/trpc";
import SiteLayout from "@/components/SiteLayout";
import { RecordCard, Thumb } from "@/components/RecordCard";
import { aapbCatalogUrl, buildSearchUrl, formatDate, mediaLabel } from "@/lib/format";

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-4 py-2.5 border-b border-border last:border-b-0">
      <dt className="ledger-label pt-0.5">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

export default function RecordPage() {
  const { id } = useParams<{ id: string }>();
  const query = trpc.archive.record.useQuery({ id: decodeURIComponent(id ?? "") }, { retry: false });

  if (query.isLoading) {
    return (
      <SiteLayout>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-4">
          <div className="h-10 w-2/3 bg-paper-deep/60 rounded animate-pulse" />
          <div className="h-64 bg-paper-deep/60 rounded animate-pulse" />
        </div>
      </SiteLayout>
    );
  }

  if (query.isError || !query.data) {
    const missing = query.error?.data?.code === "NOT_FOUND";
    return (
      <SiteLayout>
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 text-center">
          <h1 className="text-3xl font-semibold">{missing ? "No such record in this snapshot" : "The record could not be loaded"}</h1>
          <p className="text-muted-foreground mt-3">
            {missing ? <>We could not find <code className="text-xs">{id}</code>. It may be outside the harvested part of the archive.</> : query.error?.message}
          </p>
          <Link href="/search" className="inline-flex items-center gap-1 mt-6 text-rust font-medium hover:underline">
            <ArrowLeft className="h-4 w-4" /> Back to search
          </Link>
        </div>
      </SiteLayout>
    );
  }

  const { record: r, related, transcript } = query.data;

  return (
    <SiteLayout>
      <article className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
        <Link href="/search" className="inline-flex items-center gap-1 text-sm text-ink/70 hover:text-rust">
          <ArrowLeft className="h-4 w-4" /> Search
        </Link>

        <div className="mt-5 grid gap-10 lg:grid-cols-[1.3fr_1fr]">
          <div>
            <p className="ledger-label flex flex-wrap gap-x-3">
              <span className="text-rust">{formatDate(r)}</span>
              <span>{mediaLabel(r.mediaType)}</span>
              {r.states.length > 0 && <span>{r.states.join(" · ")}</span>}
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold leading-tight mt-2">{r.title || "Untitled program"}</h1>
            {r.producingOrgs.length > 0 && (
              <p className="text-lg text-ink/80 mt-2">{r.producingOrgs.join(" · ")}</p>
            )}
            <div className="mt-6">
              <Thumb item={r} className="w-full aspect-video rounded-[3px] border-2 border-ink" />
            </div>
            {r.description ? (
              <p className="mt-6 text-[1.05rem] leading-relaxed text-ink/90 whitespace-pre-line">{r.description}</p>
            ) : (
              <p className="mt-6 text-muted-foreground italic">The feed has no description for this record.</p>
            )}
            {transcript && (
              <section className="mt-8 bg-card border-2 border-ink/80 rounded-[3px]">
                <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center gap-2">
                  <span className="ledger-label !text-ink">Transcript text</span>
                  <span className="text-xs text-muted-foreground">
                    {transcript.chars.toLocaleString("en-US")} characters ·{" "}
                    {transcript.sources.map(s => (s.source === "aapb" ? "AAPB transcript" : "catalog transcript passages")).join(" + ")}
                  </span>
                </div>
                <p className="px-4 py-3 text-[0.95rem] leading-relaxed text-ink/85 whitespace-pre-line">{transcript.excerpt}</p>
                <p className="px-4 pb-3 text-[0.7rem] text-muted-foreground">
                  This text is searchable on this site. Full transcripts and playback live at AAPB under their access rules.
                </p>
              </section>
            )}
            <a
              href={aapbCatalogUrl(r.id)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 mt-6 bg-ink text-paper px-4 py-2.5 rounded-[3px] text-sm font-medium hover:bg-ink/90"
            >
              View on americanarchive.org <ExternalLink className="h-4 w-4" />
            </a>
            <p className="text-xs text-muted-foreground mt-2">Playback and rights live at AAPB. This site shows metadata only.</p>
          </div>

          <aside>
            <div className="bg-card border border-border rounded-[3px] px-5 py-3">
              <dl>
                <MetaRow label="Record ID"><code className="text-xs">{r.id}</code></MetaRow>
                <MetaRow label="Date">{r.date || "—"}</MetaRow>
                <MetaRow label="Media">{mediaLabel(r.mediaType)}</MetaRow>
                <MetaRow label="Genres">{r.genres.length ? r.genres.join(", ") : "—"}</MetaRow>
                <MetaRow label="Holding">{r.holdingInstitution || "—"}</MetaRow>
                <MetaRow label="Produced by">{r.producingOrgs.length ? r.producingOrgs.join(", ") : "—"}</MetaRow>
                <MetaRow label="Contributing">{r.contributingOrgs.length ? r.contributingOrgs.join(", ") : "—"}</MetaRow>
                <MetaRow label="States">{r.states.length ? r.states.join(", ") : "—"}</MetaRow>
                <MetaRow label="Transcript">{transcript ? `${transcript.chars.toLocaleString("en-US")} chars (searchable)` : "—"}</MetaRow>
                <MetaRow label="Last updated">{r.datestamp ? new Date(r.datestamp).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "—"}</MetaRow>
                <MetaRow label="Source">{r.source === "aapb_oai" ? "AAPB OAI-PMH feed" : r.source}</MetaRow>
              </dl>
            </div>

            {r.genres.length > 0 && (
              <div className="mt-6">
                <h2 className="ledger-label mb-3">Genres</h2>
                <div className="flex flex-wrap gap-2">
                  {r.genres.map(g => (
                    <Link key={g} href={buildSearchUrl({ filters: { genres: [g] } })} className="text-sm bg-ink text-paper rounded-full px-3 py-1 hover:bg-ink/90">
                      {g}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {(r.series.length > 0 || r.collections.length > 0) && (
              <div className="mt-6">
                <h2 className="ledger-label mb-3">Series and collections</h2>
                <div className="flex flex-wrap gap-2">
                  {[...r.series, ...r.collections].map(c => (
                    <Link key={c} href={buildSearchUrl({ filters: { collections: [c] } })} className="text-sm border border-ink/35 rounded-full px-3 py-1 hover:bg-ink hover:text-paper transition-colors">
                      {c}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {r.topics.length > 0 && (
              <div className="mt-6">
                <h2 className="ledger-label mb-3">Subjects</h2>
                <div className="flex flex-wrap gap-2">
                  {r.topics.map(t => (
                    <Link key={t} href={buildSearchUrl({ filters: { topics: [t] } })} className="text-sm border border-ink/35 rounded-full px-3 py-1 hover:bg-ink hover:text-paper transition-colors">
                      {t}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {r.people.length > 0 && (
              <div className="mt-6">
                <h2 className="ledger-label mb-3">People</h2>
                <ul className="text-sm space-y-1">
                  {r.people.map(p => <li key={p}>{p}</li>)}
                </ul>
              </div>
            )}
          </aside>
        </div>

        {related.length > 0 && (
          <section className="mt-16">
            <hr className="tape-line mb-8" />
            <h2 className="text-2xl font-semibold">On the same shelf</h2>
            <p className="text-muted-foreground mt-1">Records that share subjects with this one.</p>
            <div className="mt-5 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {related.map(item => <RecordCard key={item.id} item={item} />)}
            </div>
          </section>
        )}
      </article>
    </SiteLayout>
  );
}
