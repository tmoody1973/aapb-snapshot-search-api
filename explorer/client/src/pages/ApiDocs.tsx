import { Link } from "wouter";
import { ExternalLink } from "lucide-react";
import SiteLayout from "@/components/SiteLayout";

function Endpoint({
  method,
  path,
  summary,
  params,
  example,
}: {
  method: string;
  path: string;
  summary: string;
  params?: { name: string; desc: string }[];
  example: string;
}) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <section className="border-b-2 border-ink pb-10 mb-10 last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-3">
        <span className="ledger-label !text-[0.62rem] bg-ink text-paper px-2 py-0.5 rounded-[2px]">{method}</span>
        <code className="font-display text-xl font-semibold">{path}</code>
      </div>
      <p className="mt-2 text-ink/80 max-w-3xl">{summary}</p>
      {params && params.length > 0 && (
        <table className="mt-5 w-full text-sm border border-border bg-card rounded-[3px]">
          <thead>
            <tr className="border-b border-border">
              <th className="ledger-label text-left px-3 py-2 font-semibold">Parameter</th>
              <th className="ledger-label text-left px-3 py-2 font-semibold">Meaning</th>
            </tr>
          </thead>
          <tbody>
            {params.map(p => (
              <tr key={p.name} className="border-b border-border last:border-b-0 align-top">
                <td className="px-3 py-2 whitespace-nowrap"><code>{p.name}</code></td>
                <td className="px-3 py-2 text-ink/80">{p.desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <pre className="mt-4 text-xs sm:text-[0.8rem] bg-ink text-paper rounded-[3px] p-4 overflow-x-auto"><code>{example.replace(/ORIGIN/g, origin)}</code></pre>
    </section>
  );
}

export default function ApiDocs() {
  return (
    <SiteLayout>
      <article className="max-w-4xl mx-auto px-4 sm:px-6 py-12 prose-docs">
        <p className="ledger-label text-rust">Open JSON API · v1</p>
        <h1 className="text-4xl font-semibold mt-2">Archive Explorer API</h1>
        <p className="mt-4 text-lg text-ink/80 leading-relaxed">
          Everything the website can do, over plain HTTPS and JSON. No key, no sign-up. Every endpoint
          sends <code>Access-Control-Allow-Origin: *</code>, so browser apps on any domain can call it directly.
        </p>

        <section className="mt-8 bg-card border-2 border-ink rounded-[3px] p-5 text-sm leading-relaxed">
          <p className="font-semibold font-display text-base">What this snapshot covers — and what it doesn't</p>
          <dl className="mt-3 space-y-3">
            <div>
              <dt className="ledger-label">Online Reading Room only</dt>
              <dd className="mt-0.5 text-ink/80">The AAPB OAI-PMH feed carries only Online Reading Room items, so this index holds only those. Items that exist in the catalog but aren't playable online are not included.</dd>
            </div>
            <div>
              <dt className="ledger-label">Transcripts are searchable</dt>
              <dd className="mt-0.5 text-ink/80">
                AAPB's catalog searches a Solr <code>text</code> field that includes transcript and caption text, so it finds programs
                where a word is only spoken. This API does the same: for each record the harvester reads the public transcript file the
                catalog itself uses (<code>s3://americanarchive.org/transcripts/…-transcript.json|txt</code>), stores the text, and matches
                query words in it with word-boundary regular expressions. Results matched inside a transcript carry a short{" "}
                <code>snippet</code> (about 300 characters) and <code>matchSource: "transcript"</code>. Full transcript text is never
                served; playback and full transcripts stay with AAPB under their access rules.
              </dd>
            </div>
            <div>
              <dt className="ledger-label">Meaning search (embeddings)</dt>
              <dd className="mt-0.5 text-ink/80">
                <code>semantic=1</code> ranks records by similarity between a small sentence-embedding model (all-MiniLM-L6-v2, 384
                dimensions, run in-process) and the query. It finds "affordable apartments" broadcasts about rent control even when no
                word overlaps. Vectors live in one database table and are scored in memory (a few milliseconds per query over tens of
                thousands of records); no vector database is needed at this size. Results carry <code>score</code> (0–1) and{" "}
                <code>mode: "semantic"</code>.
              </dd>
            </div>
            <div>
              <dt className="ledger-label">Genres and collections</dt>
              <dd className="mt-0.5 text-ink/80">Parsed from the MODS <code>&lt;genre&gt;</code> and <code>&lt;relatedItem&gt;</code> elements in the feed (about a quarter of records carry a genre). As AAPB itself notes, genre tags do not cover all content. <b>Asset type</b> (compilation, segment, ...) is not in the feed, so it is not a filter here.</dd>
            </div>
            <div>
              <dt className="ledger-label">Dates</dt>
              <dd className="mt-0.5 text-ink/80">About half of digitized records carry a date, as AAPB notes. Undated records can't be filtered by year or exact date.</dd>
            </div>
            <div>
              <dt className="ledger-label">No audio or video</dt>
              <dd className="mt-0.5 text-ink/80">This API never serves media. Every record links to its AAPB catalog page, where playback and rights live.</dd>
            </div>
            <div>
              <dt className="ledger-label">Runs on</dt>
              <dd className="mt-0.5 text-ink/80">This hosted edition uses a managed TiDB (MySQL-compatible) database. The <a className="text-rust underline" href="https://github.com/tmoody1973/aapb-snapshot-search-api" target="_blank" rel="noreferrer">Python edition</a> uses SQLite and serves one process comfortably; for a multi-instance deployment, move to Postgres full-text search or Meilisearch.</dd>
            </div>
          </dl>
        </section>

        <div className="mt-10" id="ask">
          <Endpoint
            method="GET"
            path="/api/v1/search"
            summary="Full-text search across titles, descriptions, subjects, people, station names — and, by default, transcript text — with filters, facet counts and paging."
            params={[
              { name: "q", desc: "Words to look for. Each word matches the start of a word, so milw finds Milwaukee and rent does not match current." },
              { name: "in", desc: "all (default: catalog text and transcripts), metadata (catalog text only) or transcript (spoken words only)" },
              { name: "semantic", desc: "1 ranks by meaning (embedding similarity) instead of keywords; combine with any filter" },
              { name: "min_score", desc: "Semantic mode only: minimum similarity 0–1 (default 0.3)" },
              { name: "states", desc: "State name(s), comma-separated, e.g. Wisconsin,Iowa" },
              { name: "producing_orgs", desc: "Producing station name(s), comma-separated" },
              { name: "contributing_orgs", desc: "Contributing station name(s)" },
              { name: "stations", desc: "Station key(s) or exact org name(s), comma-separated, e.g. wpr,pbs-wisconsin. A record matches if it lists any of the station's name variants as producing or contributing organization. See /api/v1/stations for keys." },
              { name: "media_types", desc: "Sound or Moving Image" },
              { name: "topics", desc: "Subject heading(s), comma-separated" },
              { name: "genres", desc: "AAPB genre(s), comma-separated: News, Interview, Documentary, Call-in, Debate, Performance, ..." },
              { name: "collections", desc: "Collection or series title(s), comma-separated" },
              { name: "date", desc: "Exact date or prefix: 1974, 1974-05 or 1974-05-02" },
              { name: "year_from / year_to", desc: "Broadcast or holding year range" },
              { name: "match", desc: "all (default: every word must match) or any (any word may match, ranked by how many hit)" },
              { name: "sort", desc: "relevance (default when q is set), newest, oldest" },
              { name: "page / page_size", desc: "1-based page, up to 100 results per page (default 20)" },
            ]}
            example={`curl "ORIGIN/api/v1/search?q=milwaukee&states=Wisconsin&page_size=5"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/records/:id"
            summary="One record with every field (subjects, people, producing and contributing organizations, holding institution) plus up to six related records that share subjects."
            example={`curl "ORIGIN/api/v1/records/cpb-aacip-513-000000145w"`}
          />
          <div id="stations" className="mb-6">
            <h2 className="text-2xl font-semibold">Stations</h2>
            <p className="mt-2 text-ink/80 max-w-3xl">
              AAPB names the same station many ways over the decades ("PBS Wisconsin", "Wisconsin Public Television",
              "Wisconsin Public Television (WHA-TV)"). A <b>station key</b> groups every name variant, so one call covers
              the station's whole history. A Station Historian Forge install stores one key (<code>wpr</code>,{" "}
              <code>pbs-wisconsin</code>, <code>wuwm</code>, <code>wmvs</code>) and calls these routes from its Remote
              functions. Any other organization also works by key (a slug of its name, shown in{" "}
              <code>/api/v1/stations</code>) or by exact name.
            </p>
          </div>
          <Endpoint
            method="GET"
            path="/api/v1/stations"
            summary="The station directory: every organization in the snapshot with its key, name variants, record count and state. Curated Wisconsin stations come first, then the largest stations."
            params={[
              { name: "state", desc: "Only stations whose records are mostly from this state, e.g. Wisconsin (the name is also matched inside organization names)" },
              { name: "limit", desc: "Max stations to return, up to 500 (default 100)" },
            ]}
            example={`curl "ORIGIN/api/v1/stations?state=Wisconsin"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/stations/:key"
            summary="Station profile: name variants, coverage (first and last year, records per decade), media mix, top topics and series, and the newest records. This is what a Jira or Confluence panel shows as 'this station in the archive'."
            example={`curl "ORIGIN/api/v1/stations/wpr"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/stations/:key/search"
            summary="Search limited to one station. Every /search parameter works; facets (topics, decades, genres, people's subjects) are counted within the station, so you see what this station covered, not the whole archive."
            params={[
              { name: "q", desc: "Optional words, e.g. milwaukee, busing, rent" },
              { name: "topics / year_from / year_to / ...", desc: "Any search filter" },
            ]}
            example={`curl "ORIGIN/api/v1/stations/pbs-wisconsin/search?q=milwaukee&year_from=1960&year_to=1990"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/stations/:key/timeline"
            summary="Records per year for the station, plus the years with no records (gaps). With topic=, only records on that subject: 'what did WPR air about rent, year by year'. An anniversary engine or a Then and Now bridge reads this to find the decades a station covered an issue."
            params={[
              { name: "topic", desc: "Subject heading exactly as in topics facets, e.g. Rent" },
              { name: "from / to", desc: "Year window (default 1900–2100)" },
            ]}
            example={`curl "ORIGIN/api/v1/stations/wpr/timeline?topic=Rent"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/stations/:key/ask"
            summary="Ask a question about one station's coverage. Same model pipeline as /api/v1/ask, with every search limited to the station; the response says which station it answered for. Cached 6 hours per question; 20 new questions per hour per client."
            example={`curl "ORIGIN/api/v1/stations/wpr/ask?q=what+did+WPR+air+about+busing+in+Madison"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/ask"
            summary="Question answering over the archive: a model rewrites the question into related search words (rent, rents, landlord, tenants for housing costs), the raw question is also run through meaning search, the two lists are merged, and a second model writes a 3–5 sentence answer citing the matching records, including transcript snippets when present. Cached 6 hours per question; limited to 20 new questions per hour per client."
            params={[
              { name: "q", desc: "The question in plain words, e.g. how did public radio cover rent control" },
              { name: "filters", desc: "Any search filters above (states, genres, year_from, ...) apply to the expanded search too" },
            ]}
            example={`curl "ORIGIN/api/v1/ask?q=how+did+public+radio+cover+rent+control&states=New+York"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/stats"
            summary="Collection totals: records, stations, states, topics, year range, media mix, top states, stations and topics, and the date of the last import."
            example={`curl "ORIGIN/api/v1/stats"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/featured"
            summary="Home-page showcases: records that mention Milwaukee, and records held in or produced in Wisconsin."
            example={`curl "ORIGIN/api/v1/featured"`}
          />
          <Endpoint
            method="GET"
            path="/api/v1/health"
            summary="Liveness check with the record count and last import time."
            example={`curl "ORIGIN/api/v1/health"`}
          />
        </div>

        <section className="border-t-2 border-ink pt-10">
          <h2 className="text-2xl font-semibold">Search response</h2>
          <pre className="mt-4 text-xs sm:text-[0.8rem] bg-ink text-paper rounded-[3px] p-4 overflow-x-auto"><code>{`{
  "query": "milwaukee",
  "filters": { "states": ["Wisconsin"] },
  "sort": "relevance",
  "total": 3, "page": 1, "pageSize": 5, "pages": 1,
  "tookMs": 84.2,
  "results": [
    {
      "id": "cpb-aacip-...",
      "title": "...",
      "date": "1974-05-02", "year": 1974,
      "mediaType": "Sound",
      "thumbnailUrl": "https://s3.amazonaws.com/americanarchive.org/thumbnail/....jpg",
      "description": "...",
      "producingOrgs": ["WUWM (Radio station : Milwaukee, Wis.)"],
      "states": ["Wisconsin"]
    }
  ],
  "facets": {
    "states": [{ "value": "Wisconsin", "count": 3 }],
    "producingOrgs": [], "contributingOrgs": [], "mediaTypes": [], "topics": []
  },
  "decades": [{ "value": "1970s", "count": 2 }]
}`}</code></pre>

          <h2 className="text-2xl font-semibold mt-10">Errors</h2>
          <p className="mt-2 text-ink/80">
            Errors return the matching HTTP status and a JSON body:
          </p>
          <pre className="mt-4 text-xs sm:text-[0.8rem] bg-ink text-paper rounded-[3px] p-4 overflow-x-auto"><code>{`{ "error": { "status": 404, "code": "not_found", "message": "No record with id ... in this snapshot" } }`}</code></pre>

          <h2 className="text-2xl font-semibold mt-10">Use it from JavaScript</h2>
          <pre className="mt-4 text-xs sm:text-[0.8rem] bg-ink text-paper rounded-[3px] p-4 overflow-x-auto"><code>{`const res = await fetch(\`\${location.origin}/api/v1/search?q=\${encodeURIComponent("busing")}&year_from=1970&year_to=1979\`);
const { total, results, facets } = await res.json();
console.log(total, results[0]?.title);`}</code></pre>

          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            <Link href="/search" className="block bg-card border border-border rounded-[3px] p-5 hover:border-ink card-lift">
              <div className="font-display font-semibold text-lg">Try it in the UI</div>
              <p className="text-sm text-muted-foreground mt-1">Run a query, then copy the same URL from your address bar into the API with q=.</p>
            </Link>
            <a href="https://github.com/tmoody1973/aapb-snapshot-search-api" target="_blank" rel="noreferrer" className="block bg-card border border-border rounded-[3px] p-5 hover:border-ink card-lift">
              <div className="font-display font-semibold text-lg flex items-center gap-1.5">Python edition <ExternalLink className="h-4 w-4 text-rust" /></div>
              <p className="text-sm text-muted-foreground mt-1">The same snapshot as a FastAPI + SQLite service, with a harvester for refreshing it.</p>
            </a>
          </div>
        </section>
      </article>
    </SiteLayout>
  );
}
