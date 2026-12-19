import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getFeatured, getRecord, getStats, searchArchive } from "./archive";
import { publicProcedure, router } from "./_core/trpc";
import { allowAsk, askArchive, isAskCached } from "./ask";

const filtersSchema = z.object({
  states: z.array(z.string()).optional(),
  producingOrgs: z.array(z.string()).optional(),
  contributingOrgs: z.array(z.string()).optional(),
  mediaTypes: z.array(z.string()).optional(),
  topics: z.array(z.string()).optional(),
  genres: z.array(z.string()).optional(),
  collections: z.array(z.string()).optional(),
  date: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional(),
  yearFrom: z.number().int().optional(),
  yearTo: z.number().int().optional(),
});

export const archiveRouter = router({
  search: publicProcedure
    .input(z.object({
      q: z.string().max(300).default(""),
      filters: filtersSchema.default({}),
      page: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(100).default(20),
      sort: z.enum(["relevance", "newest", "oldest"]).default("relevance"),
      match: z.enum(["all", "any"]).default("all"),
      in: z.enum(["all", "metadata", "transcript"]).default("all"),
      semantic: z.boolean().default(false),
      minScore: z.number().min(0).max(1).optional(),
    }))
    .query(({ input }) => searchArchive(input)),

  record: publicProcedure
    .input(z.object({ id: z.string().min(1).max(200) }))
    .query(async ({ input }) => {
      const found = await getRecord(input.id);
      if (!found) throw new TRPCError({ code: "NOT_FOUND", message: `No archive record ${input.id}` });
      return found;
    }),

  ask: publicProcedure
    .input(z.object({
      question: z.string().min(3).max(300),
      filters: filtersSchema.default({}),
    }))
    .mutation(async ({ input, ctx }) => {
      if (!isAskCached(input.question, input.filters) && !allowAsk(ctx.req.ip ?? "unknown")) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many questions in the last hour — plain search still works." });
      }
      return askArchive(input.question, input.filters);
    }),

  stats: publicProcedure.query(() => getStats()),

  featured: publicProcedure.query(() => getFeatured()),
});
