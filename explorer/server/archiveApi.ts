import { Router, type Request, type Response } from "express";
import { getFeatured, getRecord, getStats, searchArchive } from "./archive";
import { parseSearchQuery, type ParsedQuery } from "./archiveParams";
import { allowAsk, askArchive, isAskCached } from "./ask";
import { findStation, listStations, resolveStations, stationProfile, stationTimeline, type Station } from "./stations";
import { CURATED_STATIONS } from "../shared/stations";
import type { SearchResponse } from "../shared/archiveTypes";

/**
 * Public, CORS-open JSON API over the AAPB snapshot: /api/v1/*
 *
 * Every response carries `Access-Control-Allow-Origin: *` so a third-party app
 * (a Forge panel, a notebook, a bot) can call it straight from the browser.
 *
 * Station routes scope everything to one organization and all of its historical
 * name variants: /api/v1/stations/{key}, .../search, .../timeline, .../ask.
 * A Station Historian Forge install for WPR or PBS Wisconsin stores one key and
 * calls /stations/{key}/... from its Remote functions.
 */

const CACHE = {
  health: "public, max-age=60",
  stats: "public, max-age=300",
  search: "public, max-age=120",
  record: "public, max-age=3600",
  station: "public, max-age=600",
};

function send(res: Response, status: number, body: unknown, cache: string) {
  res.status(status).set("Cache-Control", cache).json(body);
}

function fail(res: Response, status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  send(res, status, { error: { status, code, message, ...extra } }, "no-cache");
}

function pages(total: number, pageSize: number) {
  return Math.max(1, Math.ceil(total / pageSize));
}

function publicSearchBody(params: ReturnType<typeof parseSearchQuery>["params"], result: SearchResponse) {
  return {
    query: params.q || null,
    filters: params.filters,
    sort: params.sort,
    mode: result.mode,
    in: result.in,
    highlight: result.highlight,
    total: result.total,
    page: result.page,
    pageSize: result.pageSize,
    pages: pages(result.total, result.pageSize),
    tookMs: result.tookMs,
    results: result.results,
    facets: result.facets,
    orgStates: result.orgStates ?? {},
    decades: result.decades,
    snapshot: {
      source: "AAPB OAI-PMH (MODS) snapshot",
      metadataOnly: true,
      note: "result.snippet is a short transcript passage (max ~300 chars); full transcripts are never served.",
    },
  };
}

function wrap(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    fn(req, res).catch(error => {
      console.error("[api/v1]", req.originalUrl, error);
      if (!res.headersSent) fail(res, 500, "server_error", "The archive query failed. Try again shortly.");
    });
  };
}

function clientKey(req: Request): string {
  return String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "unknown").split(",")[0].trim();
}

function stationSummary(st: Station) {
  return { key: st.key, name: st.name, state: st.state, orgNames: st.orgNames, recordCount: st.recordCount, curated: st.curated };
}

/** Load a station by key or org name, or answer 404 with the curated keys as a hint. */
async function requireStation(req: Request, res: Response): Promise<Station | null> {
  const input = decodeURIComponent(String(req.params.key ?? ""));
  const st = input ? await findStation(input) : null;
  if (!st) {
    fail(res, 404, "station_not_found", `No station "${input}" in this snapshot`, {
      hint: "Use a station key (see /api/v1/stations) or an exact organization name from search results",
      curatedKeys: CURATED_STATIONS.map(s => s.key),
    });
    return null;
  }
  return st;
}

/** Apply ?stations=wpr,pbs-wisconsin (keys or org names) to parsed search params. */
async function applyStationsParam(query: Record<string, unknown>, parsed: ParsedQuery): Promise<void> {
  const raw = query.stations ?? query.station;
  const values = (Array.isArray(raw) ? raw : [raw])
    .filter((v): v is string => typeof v === "string")
    .flatMap(v => v.split(","))
    .map(v => v.trim())
    .filter(Boolean);
  if (!values.length) return;
  const resolved = await resolveStations(values);
  if (resolved.orgNames.length) parsed.params.filters.anyOrgs = resolved.orgNames;
  if (resolved.missing.length) parsed.notices.push(`unknown stations ignored: ${resolved.missing.join(", ")}`);
}

/** GET .../ask shared by /ask and /stations/{key}/ask. */
async function askHandler(req: Request, res: Response, parsed: ParsedQuery, station?: Station) {
  const { params } = parsed;
  if (!params.q || params.q.length < 3) {
    fail(res, 400, "missing_question", "Pass a question with q=, at least 3 characters");
    return;
  }
  if (!isAskCached(params.q, params.filters) && !allowAsk(clientKey(req))) {
    fail(res, 429, "rate_limited", "Too many questions in the last hour. Plain search (/api/v1/search) has no limit.");
    return;
  }
  const result = await askArchive(params.q, params.filters);
  send(res, 200, {
    station: station ? stationSummary(station) : undefined,
    question: result.question,
    expandedTerms: result.expandedTerms,
    answer: result.answer,
    cached: result.cached,
    total: result.search.total,
    tookMs: result.search.tookMs,
    results: result.search.results,
    facets: result.search.facets,
  }, "no-store");
}

export function archiveApiRouter(): Router {
  const router = Router();

  router.get("/health", wrap(async (_req, res) => {
    const stats = await getStats();
    send(res, 200, {
      status: "ok",
      totalRecords: stats.totalRecords,
      lastImport: stats.lastImport,
      api: "AAPB Archive Explorer v1",
    }, CACHE.health);
  }));

  router.get("/stats", wrap(async (_req, res) => {
    const stats = await getStats();
    send(res, 200, stats, CACHE.stats);
  }));

  router.get("/search", wrap(async (req, res) => {
    const parsed = parseSearchQuery(req.query as Record<string, unknown>);
    await applyStationsParam(req.query as Record<string, unknown>, parsed);
    const result = await searchArchive(parsed.params);
    const maxPage = pages(result.total, result.pageSize);
    if (result.total > 0 && parsed.params.page > maxPage) {
      fail(res, 404, "page_out_of_range", `page ${parsed.params.page} is past the last page (${maxPage})`, { pages: maxPage });
      return;
    }
    send(res, 200, { ...publicSearchBody(parsed.params, result), notices: parsed.notices }, CACHE.search);
  }));

  router.get("/records/:id", wrap(async (req, res) => {
    const id = String(req.params.id).replace(/\.(json|xml)$/i, "");
    const found = await getRecord(id);
    if (!found) {
      fail(res, 404, "not_found", `No record with id ${id} in this snapshot`, {
        hint: "Look for the id in search results (field: id), e.g. cpb-aacip-513-000000145w",
      });
      return;
    }
    send(res, 200, found, CACHE.record);
  }));

  router.get("/featured", wrap(async (_req, res) => {
    const { milwaukee, wisconsin } = await getFeatured();
    send(res, 200, {
      milwaukee: { query: "milwaukee", total: milwaukee.total, results: milwaukee.results },
      wisconsin: { state: "Wisconsin", total: wisconsin.total, results: wisconsin.results },
    }, CACHE.search);
  }));

  /**
   * GET /api/v1/ask?q=cost+of+housing&states=Wisconsin
   * Model-expanded search + a short grounded answer. Costs two model calls;
   * cached for 6 hours per question, limited to 20 calls/hour per client.
   */
  router.get("/ask", wrap(async (req, res) => {
    const parsed = parseSearchQuery(req.query as Record<string, unknown>);
    await applyStationsParam(req.query as Record<string, unknown>, parsed);
    await askHandler(req, res, parsed);
  }));

  /**
   * GET /api/v1/stations?state=Wisconsin&limit=50
   * Every organization in the snapshot with a station key, record count and state.
   * Curated stations (wpr, pbs-wisconsin, wuwm, wmvs) come first.
   */
  router.get("/stations", wrap(async (req, res) => {
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    const limitParsed = parseInt(String(req.query.limit ?? ""), 10);
    const limit = Number.isFinite(limitParsed) && limitParsed > 0 ? Math.min(limitParsed, 500) : 100;
    const stations = await listStations({ state, limit });
    send(res, 200, { state: state ?? null, total: stations.length, stations }, CACHE.station);
  }));

  /**
   * GET /api/v1/stations/wpr
   * Profile: name variants, years covered, media mix, top topics and series,
   * decades, plus the newest few records.
   */
  router.get("/stations/:key", wrap(async (req, res) => {
    const st = await requireStation(req, res);
    if (!st) return;
    const [profile, recent] = await Promise.all([
      stationProfile(st),
      st.orgNames.length
        ? searchArchive({ q: "", filters: { anyOrgs: st.orgNames }, page: 1, pageSize: 6, sort: "newest" })
        : Promise.resolve(null),
    ]);
    send(res, 200, {
      station: stationSummary(st),
      homepage: st.homepage ?? null,
      note: st.note ?? null,
      coverage: { yearMin: profile.yearMin, yearMax: profile.yearMax, decades: profile.decades },
      mediaMix: profile.mediaMix,
      topTopics: profile.topTopics,
      topSeries: profile.topSeries,
      recent: recent?.results ?? [],
      links: {
        search: `/api/v1/stations/${st.key}/search?q=`,
        timeline: `/api/v1/stations/${st.key}/timeline`,
        ask: `/api/v1/stations/${st.key}/ask?q=`,
      },
    }, CACHE.station);
  }));

  /**
   * GET /api/v1/stations/wpr/search?q=madison&topics=Rent
   * Every /search parameter works, plus optional ?topic= / ?topics=; results are
   * limited to the station's records. Facets are computed within the station.
   */
  router.get("/stations/:key/search", wrap(async (req, res) => {
    const st = await requireStation(req, res);
    if (!st) return;
    const parsed = parseSearchQuery(req.query as Record<string, unknown>);
    parsed.params.filters.anyOrgs = st.orgNames.length ? st.orgNames : ["__none__"];
    const result = await searchArchive(parsed.params);
    send(res, 200, { station: stationSummary(st), ...publicSearchBody(parsed.params, result), notices: parsed.notices }, CACHE.search);
  }));

  /**
   * GET /api/v1/stations/wpr/timeline?topic=Rent&from=1970&to=1999
   * Records per year for the station, optionally only records on one topic.
   * This is what an anniversary engine or a "Then and Now" bridge reads.
   */
  router.get("/stations/:key/timeline", wrap(async (req, res) => {
    const st = await requireStation(req, res);
    if (!st) return;
    const q = req.query as Record<string, unknown>;
    const num = (v: unknown) => {
      const n = parseInt(String(v ?? ""), 10);
      return Number.isFinite(n) && n >= 1000 && n <= 2100 ? n : undefined;
    };
    const topic = typeof q.topic === "string" && q.topic.trim() ? q.topic.trim() : undefined;
    const years = await stationTimeline(st, { topic, from: num(q.from ?? q.year_from), to: num(q.to ?? q.year_to) });
    const total = years.reduce((sum, y) => sum + y.count, 0);
    send(res, 200, {
      station: stationSummary(st),
      topic: topic ?? null,
      from: num(q.from ?? q.year_from) ?? 1900,
      to: num(q.to ?? q.year_to) ?? 2100,
      total,
      years,
      gaps: gapYears(years),
    }, CACHE.station);
  }));

  /** GET /api/v1/stations/wpr/ask?q=what+did+WPR+say+about+busing+in+the+1970s */
  router.get("/stations/:key/ask", wrap(async (req, res) => {
    const st = await requireStation(req, res);
    if (!st) return;
    const parsed = parseSearchQuery(req.query as Record<string, unknown>);
    parsed.params.filters.anyOrgs = st.orgNames.length ? st.orgNames : ["__none__"];
    await askHandler(req, res, parsed, st);
  }));

  router.use((req, res) => {
    fail(res, 404, "unknown_endpoint", `No API endpoint at ${req.method} ${req.baseUrl}${req.path}`, {
      endpoints: [
        "/api/v1/health",
        "/api/v1/stats",
        "/api/v1/search",
        "/api/v1/records/:id",
        "/api/v1/featured",
        "/api/v1/ask",
        "/api/v1/stations",
        "/api/v1/stations/:key",
        "/api/v1/stations/:key/search",
        "/api/v1/stations/:key/timeline",
        "/api/v1/stations/:key/ask",
      ],
    });
  });

  return router;
}

/** Years with no records between the first and last year that has some (e.g. "1971-1974"). */
export function gapYears(years: { year: number; count: number }[]): string[] {
  const present = new Set(years.filter(y => y.count > 0).map(y => y.year));
  const sorted = Array.from(present).sort((a, b) => a - b);
  if (sorted.length < 2) return [];
  const gaps: string[] = [];
  let start: number | null = null;
  for (let y = sorted[0]; y <= sorted[sorted.length - 1]; y++) {
    if (!present.has(y)) start ??= y;
    else if (start != null) {
      const end = y - 1;
      gaps.push(start === end ? String(start) : `${start}-${end}`);
      start = null;
    }
  }
  return gaps;
}
