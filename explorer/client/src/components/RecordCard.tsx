import { Link } from "wouter";
import { Headphones, ImageOff, Film, Quote, Sparkles } from "lucide-react";
import type { ArchiveListItem } from "@shared/archiveTypes";
import { formatDate, mediaLabel, recordHref } from "@/lib/format";
import { useState } from "react";

export function Thumb({ item, className = "" }: { item: ArchiveListItem; className?: string }) {
  const [broken, setBroken] = useState(false);
  const Icon = item.mediaType === "Moving Image" ? Film : Headphones;
  if (!item.thumbnailUrl || broken) {
    return (
      <div className={`flex items-center justify-center bg-paper-deep text-ink/40 ${className}`}>
        {item.thumbnailUrl && broken ? <ImageOff className="h-6 w-6" /> : <Icon className="h-7 w-7" />}
      </div>
    );
  }
  return (
    <img
      src={item.thumbnailUrl}
      alt=""
      loading="lazy"
      onError={() => setBroken(true)}
      className={`object-cover bg-paper-deep ${className}`}
    />
  );
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Wraps word-start matches of the query words in <mark>. */
export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const usable = terms.filter(t => t.length >= 2).slice(0, 8);
  if (!usable.length) return <>{text}</>;
  let re: RegExp;
  try {
    re = new RegExp(`(?<=^|[^a-z0-9])(${usable.map(escRe).join("|")})`, "gi");
  } catch {
    return <>{text}</>;
  }
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="bg-rust/20 text-ink rounded-[2px] px-0.5">
            {part}
          </mark>
        ) : (
          part
        )
      )}
    </>
  );
}

export function RecordCard({
  item,
  compact = false,
  highlight = [],
}: {
  item: ArchiveListItem;
  compact?: boolean;
  highlight?: string[];
}) {
  return (
    <Link
      href={recordHref(item.id)}
      className="group block bg-card border border-border rounded-[3px] overflow-hidden card-lift"
    >
      <div className="flex gap-4 p-3 sm:p-4">
        <Thumb item={item} className={`shrink-0 rounded-[2px] ${compact ? "h-16 w-20" : "h-20 w-28"}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 ledger-label !text-[0.62rem]">
            <span className="text-rust">{formatDate(item)}</span>
            <span>{mediaLabel(item.mediaType)}</span>
            {item.matchSource === "transcript" && (
              <span className="inline-flex items-center gap-1 text-ink/75">
                <Quote className="h-3 w-3" /> in transcript
              </span>
            )}
            {item.matchSource === "semantic" && item.score != null && (
              <span className="inline-flex items-center gap-1 text-ink/75" title="Embedding similarity to the question">
                <Sparkles className="h-3 w-3" /> meaning {item.score.toFixed(2)}
              </span>
            )}
          </div>
          <h3 className="font-display text-[1.02rem] font-semibold leading-snug mt-1 group-hover:text-rust transition-colors line-clamp-2">
            {item.title || "Untitled program"}
          </h3>
          {item.producingOrgs.length > 0 && (
            <p className="text-xs text-muted-foreground mt-1 truncate">{item.producingOrgs[0]}</p>
          )}
          {item.snippet ? (
            <p className="text-sm text-ink/80 mt-2 bg-paper-deep/60 border-l-2 border-rust pl-2.5 pr-2 py-1.5 leading-relaxed line-clamp-3">
              <Highlight text={item.snippet} terms={highlight} />
            </p>
          ) : (
            !compact &&
            item.description && (
              <p className="text-sm text-muted-foreground mt-1.5 line-clamp-2 leading-relaxed">{item.description}</p>
            )
          )}
          {item.states.length > 0 && (
            <p className="text-[0.7rem] text-muted-foreground/80 mt-1 truncate">
              {item.states.slice(0, 2).join(" · ")}
              {item.states.length > 2 && ` +${item.states.length - 2}`}
            </p>
          )}
        </div>
      </div>
    </Link>
  );
}
