import { Router, type Request, type Response } from "express";
import { getFeatured, getRecord, getStats, searchArchive } from "./archive";
import { parseSearchQuery } from "./archiveParams";
import { allowAsk, askArchive, isAskCached } from "./ask";
import type { SearchResponse } from "../shared/archiveTypes";

/**
 * Public, CORS-open JSON API over the AAPB snapshot: /api/v1/*
 *
 * Every response carries `Access-Control-Allow-Origin: *` so a third-party app
 * (a Forge panel, a notebook, a bot) can call it straight from the browser.
 */

const CACHE = {
  health: "public, max-age=60",
  stats: "public, max-age=300",
  search: "public, max-age=120",
  record: "public, max-age=3600",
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
    const { params, notices } = parseSearchQuery(req.query as Record<string, unknown>);
    const result = await searchArchive(params);
    const maxPage = pages(result.total, result.pageSize);
    if (result.total > 0 && params.page > maxPage) {
      fail(res, 404, "page_out_of_range", `page ${params.page} is past the last page (${maxPage})`, { pages: maxPage });
      return;
    }
    send(res, 200, { ...publicSearchBody(params, result), notices }, CACHE.search);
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
    const { params } = parseSearchQuery(req.query as Record<string, unknown>);
    if (!params.q || params.q.length < 3) {
      fail(res, 400, "missing_question", "Pass a question with q=, at least 3 characters");
      return;
    }
    const client = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "unknown").split(",")[0].trim();
    if (!isAskCached(params.q, params.filters) && !allowAsk(client)) {
      fail(res, 429, "rate_limited", "Too many questions in the last hour. Plain search (/api/v1/search) has no limit.");
      return;
    }
    const result = await askArchive(params.q, params.filters);
    send(res, 200, {
      question: result.question,
      expandedTerms: result.expandedTerms,
      answer: result.answer,
      cached: result.cached,
      total: result.search.total,
      tookMs: result.search.tookMs,
      results: result.search.results,
      facets: result.search.facets,
    }, "no-store");
  }));

  router.use((req, res) => {
    fail(res, 404, "unknown_endpoint", `No API endpoint at ${req.method} ${req.baseUrl}${req.path}`, {
      endpoints: ["/api/v1/health", "/api/v1/stats", "/api/v1/search", "/api/v1/records/:id", "/api/v1/featured", "/api/v1/ask"],
    });
  });

  return router;
}
