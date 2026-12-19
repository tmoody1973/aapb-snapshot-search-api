import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { FacetKey, FacetValue } from "@shared/archiveTypes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function SearchBox({
  initial = "",
  size = "md",
  onSubmit,
  autoFocus = false,
}: {
  initial?: string;
  size?: "md" | "lg";
  onSubmit: (q: string) => void;
  autoFocus?: boolean;
}) {
  const [value, setValue] = useState(initial);
  // Keep in sync when the URL changes (e.g. quick links).
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setValue(initial);
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(value.trim());
  };
  return (
    <form onSubmit={submit} className="flex w-full gap-2" role="search">
      <div className="relative flex-1">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink/50" />
        <Input
          value={value}
          onChange={e => setValue(e.target.value)}
          placeholder="Try: rent, busing, Milwaukee, jazz, Vietnam…"
          aria-label="Search the archive"
          autoFocus={autoFocus}
          className={`pl-9 bg-card border-ink/40 rounded-[3px] ${size === "lg" ? "h-12 text-base" : "h-10"}`}
        />
      </div>
      <Button type="submit" className={`bg-rust hover:bg-rust/90 text-paper rounded-[3px] ${size === "lg" ? "h-12 px-6 text-base" : ""}`}>
        Search
      </Button>
    </form>
  );
}

type FacetSectionProps = {
  title: string;
  values: FacetValue[];
  selected: string[];
  onToggle: (value: string) => void;
  limit?: number;
  format?: (v: string) => string;
  /** Group values under headings (e.g. contributing orgs by state). Value -> group keys. */
  groups?: Record<string, string[]>;
  unknownGroup?: string;
  /** Clicking a group heading filters by that group (e.g. the state). */
  onGroupClick?: (group: string) => void;
  activeGroups?: string[];
};

export function FacetSection({
  title,
  values,
  selected,
  onToggle,
  limit = 8,
  format,
  groups,
  unknownGroup,
  onGroupClick,
  activeGroups = [],
}: FacetSectionProps) {
  const [expanded, setExpanded] = useState(false);
  if (!values.length) return null;
  const shown = expanded ? values : values.slice(0, limit);

  // Each value goes under its first group; groups keep the order of their first
  // appearance in the count-sorted list, so the busiest states come first.
  const grouped: { group: string; items: FacetValue[] }[] = [];
  const groupIndex = new Map<string, number>();
  if (groups) {
    for (const v of shown) {
      const g = groups[v.value]?.[0] ?? unknownGroup ?? "Other";
      if (!groupIndex.has(g)) {
        groupIndex.set(g, grouped.length);
        grouped.push({ group: g, items: [] });
      }
      grouped[groupIndex.get(g)!].items.push(v);
    }
  }
  const item = (v: FacetValue) => (
    <FacetItem key={v.value} v={v} active={selected.includes(v.value)} onToggle={onToggle} format={format} />
  );
  return (
    <section className="py-4 border-b border-border last:border-b-0">
      <h3 className="ledger-label mb-2.5">{title}</h3>
      <ul className="space-y-0.5">
        {groups
          ? grouped.map(({ group, items }) => {
              const isActive = activeGroups.includes(group);
              return (
                <li key={`group-${group}`} className="pt-2 first:pt-0">
                  {onGroupClick ? (
                    <button
                      type="button"
                      onClick={() => onGroupClick(group)}
                      title={`Filter to records from ${group}`}
                      className={`text-[11px] font-semibold uppercase tracking-wider hover:text-rust ${
                        isActive ? "text-rust" : "text-ink/55"
                      }`}
                    >
                      {group}
                    </button>
                  ) : (
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink/55">{group}</span>
                  )}
                  <ul className="space-y-0.5 mt-0.5">{items.map(item)}</ul>
                </li>
              );
            })
          : shown.map(item)}
      </ul>
      {values.length > limit && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="mt-2 text-xs font-medium text-ink/70 hover:text-rust flex items-center gap-1"
        >
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          {expanded ? "Show fewer" : `Show ${values.length - limit} more`}
        </button>
      )}
    </section>
  );
}

export type FacetToggles = Partial<Record<FacetKey, (value: string) => void>>;

function FacetItem({
  v,
  active,
  onToggle,
  format,
}: {
  v: FacetValue;
  active: boolean;
  onToggle: (value: string) => void;
  format?: (v: string) => string;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onToggle(v.value)}
        aria-pressed={active}
        className={`w-full flex items-baseline gap-2 text-left text-sm py-1 px-1.5 -mx-1.5 rounded-[3px] transition-colors ${
          active ? "bg-rust/10 text-rust font-medium" : "hover:bg-paper-deep"
        }`}
      >
        <span className="flex-1 min-w-0">
          <span className="truncate block">{format ? format(v.value) : v.value}</span>
        </span>
        <span className={`text-xs tabular-nums ${active ? "text-rust" : "text-muted-foreground"}`}>
          {v.count.toLocaleString("en-US")}
        </span>
      </button>
    </li>
  );
}
