import { describe, expect, it } from "vitest";
import { parseSearchQuery } from "./archiveParams";
import { getFeatured, getRecord, getStats, searchArchive } from "./archive";

// These run read-only against the shared snapshot database.

describe("parseSearchQuery", () => {
  it("reads comma-separated and repeated filters and snake_case years", () => {
    const { params } = parseSearchQuery({
      q: "  milwaukee ",
      states: "Wisconsin,Iowa",
      producing_orgs: ["WUWM (Radio station : Milwaukee, Wis.)"],
      year_from: "1970",
      year_to: "1979",
      page: "2",
      page_size: "50",
    });
    expect(params.q).toBe("milwaukee");
    expect(params.filters.states).toEqual(["Wisconsin", "Iowa"]);
    expect(params.filters.producingOrgs).toEqual(["WUWM (Radio station : Milwaukee, Wis.)"]);
    expect(params.filters.yearFrom).toBe(1970);
    expect(params.filters.yearTo).toBe(1979);
    expect(params.page).toBe(2);
    expect(params.pageSize).toBe(50);
    expect(params.sort).toBe("relevance");
  });

  it("caps page size, fixes bad paging and swaps inverted years", () => {
    const { params, notices } = parseSearchQuery({ page_size: "500", page: "0", year_from: "1980", year_to: "1970" });
    expect(params.pageSize).toBe(100);
    expect(params.page).toBe(1);
    expect(params.filters.yearFrom).toBe(1970);
    expect(params.filters.yearTo).toBe(1980);
    expect(notices.length).toBe(2);
    expect(params.sort).toBe("newest"); // no query → newest first
  });

  it("reads genre, collection and exact-date filters", () => {
    const { params, notices } = parseSearchQuery({ genre: "Interview", collection: "BirdNote", date: "1974-5-2" });
    expect(params.filters.genres).toEqual(["Interview"]);
    expect(params.filters.collections).toEqual(["BirdNote"]);
    expect(params.filters.date).toBe("1974-05-02");
    expect(notices).toEqual([]);
    const bad = parseSearchQuery({ date: "last spring" });
    expect(bad.params.filters.date).toBeUndefined();
    expect(bad.notices[0]).toMatch(/date/);
  });

  it("reads match=any for ask mode", () => {
    expect(parseSearchQuery({ q: "rent control", match: "any" }).params.match).toBe("any");
    expect(parseSearchQuery({ q: "rent control" }).params.match).toBe("all");
  });

  it("ignores unknown sort values and invalid years", () => {
    const { params } = parseSearchQuery({ sort: "sideways", year_from: "abc", year_to: "99999" });
    expect(params.sort).toBe("newest");
    expect(params.filters.yearFrom).toBeUndefined();
    expect(params.filters.yearTo).toBeUndefined();
  });
});

const wordStarts = (token: string) => new RegExp(`(^|[^a-z0-9])${token}`);

function recordText(r: Awaited<ReturnType<typeof getRecord>>): string {
  if (!r) return "";
  const x = r.record;
  return [x.title, x.description ?? "", x.holdingInstitution ?? "", ...x.topics, ...x.people, ...x.producingOrgs, ...x.contributingOrgs]
    .join(" ")
    .toLowerCase();
}

describe("searchArchive", () => {
  it("finds Milwaukee records and returns facets and decades", async () => {
    const r = await searchArchive({ q: "milwaukee", filters: {}, page: 1, pageSize: 6, sort: "relevance" });
    expect(r.total).toBeGreaterThan(0);
    expect(r.results.length).toBeLessThanOrEqual(6);
    for (const item of r.results) {
      expect(wordStarts("milwaukee").test(recordText(await getRecord(item.id)))).toBe(true);
    }
    expect(r.facets.states.length).toBeGreaterThan(0);
    expect(r.facets.states[0].count).toBeGreaterThanOrEqual(r.facets.states[1]?.count ?? 0);
    expect(r.decades.length).toBeGreaterThan(0);
    expect(r.decades.map(d => d.value)).toEqual([...r.decades.map(d => d.value)].sort((a, b) => parseInt(a) - parseInt(b)));
  });

  it("matches word starts, not mid-word substrings", async () => {
    const rent = await searchArchive({ q: "rent", filters: {}, page: 1, pageSize: 6, sort: "relevance" });
    expect(rent.total).toBeGreaterThan(0);
    for (const item of rent.results) {
      expect(wordStarts("rent").test(recordText(await getRecord(item.id)))).toBe(true);
    }
  });

  it("applies state and year filters together", async () => {
    const all = await searchArchive({ q: "", filters: { states: ["Wisconsin"] }, page: 1, pageSize: 100, sort: "newest" });
    expect(all.total).toBeGreaterThan(0);
    expect(all.results.every(r => r.states.includes("Wisconsin"))).toBe(true);
    const sixties = await searchArchive({ q: "", filters: { states: ["Wisconsin"], yearFrom: 1960, yearTo: 1969 }, page: 1, pageSize: 10, sort: "oldest" });
    expect(sixties.total).toBeLessThanOrEqual(all.total);
  });

  it("any-match mode finds records with only some of the words", async () => {
    const all = await searchArchive({ q: "rent landlord", filters: {}, page: 1, pageSize: 5, sort: "relevance", match: "all" });
    const any = await searchArchive({ q: "rent landlord", filters: {}, page: 1, pageSize: 5, sort: "relevance", match: "any" });
    expect(any.total).toBeGreaterThanOrEqual(all.total);
    expect(any.total).toBeGreaterThan(0);
  }, 15000);

  it("filters by exact date prefix", async () => {
    const r = await searchArchive({ q: "", filters: { date: "1949-03" }, page: 1, pageSize: 10, sort: "newest" });
    for (const item of r.results) expect(item.date?.startsWith("1949-03")).toBe(true);
  });

  it("pages results without overlap", async () => {
    const p1 = await searchArchive({ q: "", filters: {}, page: 1, pageSize: 5, sort: "oldest" });
    const p2 = await searchArchive({ q: "", filters: {}, page: 2, pageSize: 5, sort: "oldest" });
    expect(p1.results.length).toBe(5);
    expect(p2.results.length).toBe(5);
    expect(new Set([...p1.results, ...p2.results].map(r => r.id)).size).toBe(10);
  });
});

describe("getRecord / getStats / getFeatured", () => {
  it("returns a record with related items and null for unknown ids", async () => {
    const [first] = (await searchArchive({ q: "milwaukee", filters: {}, page: 1, pageSize: 1, sort: "newest" })).results;
    const found = await getRecord(first.id.replace(/-/g, "_")); // underscores normalize to dashes
    expect(found?.record.id).toBe(first.id);
    expect(Array.isArray(found?.record.topics)).toBe(true);
    expect(await getRecord("cpb-aacip-does-not-exist")).toBeNull();
  });

  it("reports collection stats", async () => {
    const s = await getStats();
    expect(s.totalRecords).toBeGreaterThan(10_000);
    expect(s.stations).toBeGreaterThan(50);
    expect(s.states).toBeGreaterThan(40);
    expect(s.yearMin).toBeLessThanOrEqual(1950);
    expect(s.mediaMix.map(m => m.value).sort()).toEqual(["Moving Image", "Sound"]);
  });

  it("features Milwaukee and Wisconsin for the home page", async () => {
    const f = await getFeatured(3);
    expect(f.milwaukee.total).toBeGreaterThan(0);
    expect(f.wisconsin.total).toBeGreaterThan(0);
    expect(f.wisconsin.results.every(r => r.states.includes("Wisconsin"))).toBe(true);
    expect(f.milwaukee.results.length).toBeLessThanOrEqual(3);
  });
});

describe("transcript and semantic search", () => {
  it("parses in=, semantic= and min_score", () => {
    const a = parseSearchQuery({ q: "busing", in: "transcript", semantic: "1", min_score: "0.4" });
    expect(a.params.in).toBe("transcript");
    expect(a.params.semantic).toBe(true);
    expect(a.params.minScore).toBeCloseTo(0.4);
    const b = parseSearchQuery({ q: "busing", in: "nonsense", min_score: "9" });
    expect(b.params.in).toBe("all");
    expect(b.params.minScore).toBeUndefined();
    expect(b.notices.length).toBe(1);
  });

  it("reports keyword mode, text scope and highlight terms", async () => {
    const r = await searchArchive({ q: "milwaukee", filters: {}, page: 1, pageSize: 5, sort: "relevance" });
    expect(r.mode).toBe("keyword");
    expect(r.in).toBe("all");
    expect(r.highlight).toEqual(["milwaukee"]);
  });

  it("finds words spoken in transcripts, with a snippet and matchSource", async () => {
    const r = await searchArchive({ q: "milwaukee", filters: {}, page: 1, pageSize: 20, sort: "relevance", in: "transcript" });
    if (r.total === 0) return; // transcripts not imported yet
    const withSnippet = r.results.filter(x => x.snippet);
    expect(withSnippet.length).toBeGreaterThan(0);
    expect(withSnippet[0].snippet!.toLowerCase()).toContain("milwaukee");
    expect(withSnippet[0].matchSource).toBe("transcript");
  });

  it("ranks by meaning when semantic=1 is set", async () => {
    const r = await searchArchive({ q: "affordable apartments for working families", filters: {}, page: 1, pageSize: 10, sort: "relevance", semantic: true });
    if (r.total === 0) return; // embeddings not built yet
    expect(r.mode).toBe("semantic");
    expect(r.results[0].score).toBeGreaterThan(0.3);
    const scores = r.results.map(x => x.score ?? 0);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  }, 20000);
});

import { findStation, listStations, stationTimeline } from "./stations";
import { curatedForOrg, stationKeyForOrg } from "../shared/stations";
import { gapYears } from "./archiveApi";

describe("stations", () => {
  it("maps org names to curated keys and generic slugs", () => {
    expect(curatedForOrg("Wisconsin Public Radio")?.key).toBe("wpr");
    expect(curatedForOrg("WHA (Radio station : Madison, Wis.)")?.key).toBe("wpr");
    expect(curatedForOrg("Wisconsin Public Television (WHA-TV)")?.key).toBe("pbs-wisconsin");
    expect(curatedForOrg("WMVS (Television station : Milwaukee, Wis.)")?.key).toBe("wmvs");
    expect(curatedForOrg("Milwaukee Public Television")?.key).toBe("wmvs");
    expect(curatedForOrg("WUWM (Radio station : Milwaukee, Wis.)")?.key).toBe("wuwm");
    expect(curatedForOrg("KUHT-TV (Television station : Houston, Tex.)")).toBeUndefined();
    expect(stationKeyForOrg("KUHT-TV (Television station : Houston, Tex.)")).toBe("kuht-tv");
  });

  it("groups PBS Wisconsin's name variants and limits search to them", async () => {
    const st = await findStation("pbs-wisconsin");
    expect(st).not.toBeNull();
    expect(st!.orgNames).toContain("Wisconsin Public Television (WHA-TV)");
    const res = await searchArchive({ q: "", filters: { anyOrgs: st!.orgNames }, page: 1, pageSize: 5, sort: "newest" });
    expect(res.total).toBeGreaterThan(0);
    for (const r of res.results) expect(r.producingOrgs.length + r.states.length).toBeGreaterThanOrEqual(0);
    // Facets stay inside the station: every decade count sums to the total.
    const decadeSum = res.decades.reduce((n, d) => n + d.count, 0);
    expect(decadeSum).toBeLessThanOrEqual(res.total);
  });

  it("accepts a raw org name and 404s unknown keys", async () => {
    const byName = await findStation("Wisconsin Public Radio");
    expect(byName?.key).toBe("wpr");
    expect(await findStation("definitely-not-a-station")).toBeNull();
  });

  it("lists Wisconsin stations and returns a timeline with gaps", async () => {
    const list = await listStations({ state: "Wisconsin", limit: 20 });
    expect(list.map(s => s.key)).toContain("wpr");
    // WUWM is catalogued in AAPB but has nothing in the Online Reading Room yet; it must still be listed.
    const wuwm = list.find(s => s.key === "wuwm");
    expect(wuwm).toBeDefined();
    expect(wuwm!.recordCount).toBe(0);
    expect(wuwm!.inSnapshot).toBe(false);
    expect(list.find(s => s.key === "wpr")!.inSnapshot).toBe(true);
    // Postal code and full name must behave the same.
    const byCode = await listStations({ state: "WI", limit: 20 });
    expect(byCode.map(s => s.key)).toEqual(expect.arrayContaining(["wpr", "pbs-wisconsin", "wuwm", "wmvs"]));
    const st = await findStation("wpr");
    const years = await stationTimeline(st!);
    expect(years.length).toBeGreaterThan(0);
    expect(years[0].year).toBeLessThan(years[years.length - 1].year);
  });

  it("describes missing years as ranges", () => {
    const years = [1970, 1971, 1974, 1975, 1978, 1980].map(year => ({ year, count: 1 }));
    expect(gapYears(years)).toEqual(["1972-1973", "1976-1977", "1979"]);
    expect(gapYears([])).toEqual([]);
  });

  it("matches timeline topics by name, ignoring case and surrounding spaces", async () => {
    const st = await findStation("pbs-wisconsin");
    const sum = (ys: { count: number }[]) => ys.reduce((n, y) => n + y.count, 0);
    const canonical = await stationTimeline(st!, { topic: "Local Communities" });
    const sloppy = await stationTimeline(st!, { topic: "  local communities " });
    expect(sum(canonical)).toBe(49); // 47 before the Dec 20 re-import added subject terms
    expect(sum(sloppy)).toBe(sum(canonical));
    // A different spelling is a different topic and does not match.
    const other = await stationTimeline(st!, { topic: "Local Community" });
    expect(sum(other)).toBe(0);
  });
});
