import { Link, useLocation } from "wouter";
import type { ReactNode } from "react";
import { trpc } from "@/lib/trpc";

function snapshotDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** Two overlapping tape reels: navy and rust, the Broadcast Ledger mark. */
export function ReelMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="12" cy="16" r="9.5" fill="none" stroke="#1F3A5F" strokeWidth="3" />
      <circle cx="20" cy="16" r="9.5" fill="none" stroke="#C8553D" strokeWidth="3" />
      <circle cx="12" cy="16" r="2.4" fill="#1F3A5F" />
      <circle cx="20" cy="16" r="2.4" fill="#C8553D" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <Link href="/" className="flex items-center gap-2.5 group">
      <ReelMark size={30} />
      <span className="font-display text-[1.15rem] font-semibold text-ink leading-none">Archive Explorer</span>
      <span className="hidden sm:inline ledger-label !text-[0.6rem] pl-3 ml-1 border-l-2 border-ink/30">AAPB</span>
    </Link>
  );
}

const NAV = [
  { href: "/search", label: "Search" },
  { href: "/api", label: "API" },
];

export default function SiteLayout({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const stats = trpc.archive.stats.useQuery(undefined, { staleTime: 10 * 60 * 1000, refetchOnWindowFocus: false });
  const asOf = snapshotDate(stats.data?.lastImport);
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="sticky top-0 z-30 bg-background/95 backdrop-blur border-b-2 border-ink">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex h-[68px] items-center justify-between">
          <Wordmark />
          <nav className="flex items-center gap-1">
            {NAV.map(item => {
              const active = location === item.href || location.startsWith(item.href + "/") || (item.href === "/search" && location.startsWith("/record"));
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`px-3 py-1.5 text-sm font-medium rounded-[3px] transition-colors ${
                    active ? "bg-ink text-paper" : "text-ink hover:bg-paper-deep"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t-2 border-ink mt-16">
        <div className="border-b border-ink/20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 text-xs text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
            <span className="ledger-label !text-[0.6rem]">Archive snapshot</span>
            <span>{asOf ? `as of ${asOf}` : "loading…"}</span>
            <span className="hidden sm:inline">·</span>
            <span>Data: AAPB (GBH and the Library of Congress)</span>
            <span className="hidden sm:inline">·</span>
            <span>Online Reading Room items only</span>
          </div>
        </div>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 grid gap-8 md:grid-cols-[1.4fr_1fr_1fr] text-sm">
          <div>
            <div className="flex items-center gap-2.5">
              <ReelMark size={22} />
              <span className="font-display font-semibold">Archive Explorer</span>
            </div>
            <p className="mt-3 text-muted-foreground max-w-sm leading-relaxed">
              A search index of program metadata from the American Archive of Public Broadcasting
              (AAPB), harvested from its OAI-PMH feed. Metadata and thumbnails only — playback stays
              on americanarchive.org.
            </p>
          </div>
          <div>
            <div className="ledger-label mb-3">The project</div>
            <ul className="space-y-2">
              <li><a className="hover:text-rust" href="https://americanarchive.org" target="_blank" rel="noreferrer">americanarchive.org</a></li>
              <li><a className="hover:text-rust" href="https://github.com/tmoody1973/aapb-snapshot-search-api" target="_blank" rel="noreferrer">Python API on GitHub</a></li>
              <li><Link className="hover:text-rust" href="/api">JSON API docs</Link></li>
            </ul>
          </div>
          <div>
            <div className="ledger-label mb-3">Built for</div>
            <p className="text-muted-foreground leading-relaxed">
              Station Historian, bringing AAPB and Milwaukee Legistar history into Jira, Confluence
              and Rovo for the Atlassian Codegeist 2026 challenge.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
