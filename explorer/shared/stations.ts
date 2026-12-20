/**
 * Canonical stations for the Station Historian.
 *
 * AAPB names the same organization many ways over the years. "Wisconsin Public
 * Radio" is also "WHA (Radio station : Madison, Wis.)"; "PBS Wisconsin" is also
 * "Wisconsin Public Television", "WHA-TV" and "WMVS (Television station :
 * Milwaukee, Wis.)". A station entry groups every name variant under one key so
 * a Forge app configured for one station sees all of its records.
 *
 * Any organization not listed here still gets a station page, keyed by a slug of
 * its name (see stationKeyForOrg). The curated list exists to merge variants.
 */

export type CuratedStation = {
  key: string;
  name: string;
  state: string;
  /** Org names (lowercase, exact) and patterns (tested against lowercase names). */
  aliases?: string[];
  patterns?: RegExp[];
  homepage?: string;
  note?: string;
};

export const CURATED_STATIONS: CuratedStation[] = [
  {
    key: "wpr",
    name: "Wisconsin Public Radio",
    state: "Wisconsin",
    homepage: "https://www.wpr.org",
    note: "Includes WHA radio, the University of Wisconsin station, Madison, 1917 onward.",
    aliases: ["wisconsin public radio", "wha (radio station : madison, wis.)"],
    patterns: [/^wisconsin public radio/i, /^wha\b.*radio/i, /^wpr\b/i],
  },
  {
    key: "pbs-wisconsin",
    name: "PBS Wisconsin",
    state: "Wisconsin",
    homepage: "https://www.pbswisconsin.org",
    note: "Formerly Wisconsin Public Television (WPT); includes WHA-TV, Madison.",
    aliases: [
      "pbs wisconsin",
      "wisconsin public television",
      "wisconsin public television (wha-tv)",
      "wha-tv (television station : madison, wis.)",
      "wha-tv",
      "wisconsin educational television network",
      // The Educational Communications Board is WPT's licensee; fold it in so a PBS WI install sees those records too.
      "wisconsin educational communications board",
    ],
    patterns: [/^pbs wisconsin/i, /^wisconsin public television/i, /^wha-tv/i, /^wpt\b/i, /^wisconsin educational communications board/i],
  },
  {
    key: "wuwm",
    name: "WUWM Milwaukee Public Radio",
    state: "Wisconsin",
    homepage: "https://www.wuwm.com",
    note: "Accepted into AAPB in 2024. WUWM shipped its reel-to-reel, cassette and CD collection to GBH and the Library of Congress for digitization in early 2025; nothing is in the Online Reading Room yet, so this snapshot has no WUWM records.",
    aliases: ["wuwm (radio station : milwaukee, wis.)", "milwaukee public radio"],
    patterns: [/^wuwm/i, /^milwaukee public radio/i],
  },
  {
    key: "wmvs",
    name: "Milwaukee PBS (WMVS/WMVT)",
    state: "Wisconsin",
    homepage: "https://www.milwaukeepbs.org",
    note: "Separate from PBS Wisconsin: the Milwaukee PBS stations, not WHA-TV.",
    aliases: ["wmvs (television station : milwaukee, wis.)", "wmvs", "milwaukee public television"],
    patterns: [/^wmvs/i, /^milwaukee pbs\b/i],
  },
];

/** URL-safe key for any organization name: "KUHT-TV (Television station : Houston, Tex.)" -> "kuht-tv". */
export function stationKeyForOrg(org: string): string {
  const base = org
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "unknown";
}

export function curatedForOrg(org: string): CuratedStation | undefined {
  const lower = org.trim().toLowerCase();
  for (const s of CURATED_STATIONS) {
    if (s.aliases?.includes(lower)) return s;
    if (s.patterns?.some(p => p.test(lower))) return s;
  }
  return undefined;
}

export function curatedByKey(key: string): CuratedStation | undefined {
  const k = key.trim().toLowerCase();
  return CURATED_STATIONS.find(s => s.key === k);
}
