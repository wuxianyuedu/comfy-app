import "server-only";

import { z } from "zod";

import { authedProcedure } from "~/server/api/trpc";
import { createAppMediaExecutor } from "~/server/api/workshop-media-executor";
import { WORKFLOW_CATALOG_KINDS } from "~/lib/workflow/workflow-catalog";

/** 工坊目录过程（系列 / 集 / 系列资产 / 资产库），拆出以守住单文件 400 行硬闸。 */
export const workshopCatalogProcedures = {
  listWorkflows: authedProcedure
    .input(
      z.object({
        kind: z.enum(WORKFLOW_CATALOG_KINDS),
        sessionId: z.string().min(1).optional(),
      }),
    )
    .query(async ({ input }) => createAppMediaExecutor().listWorkflows(input)),

  listSkills: authedProcedure
    .input(
      z
        .object({
          category: z.string().optional(),
          q: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => createAppMediaExecutor().listSkills(input ?? {})),

  listSeries: authedProcedure
    .input(z.object({ sessionId: z.string().min(1).optional() }).optional())
    .query(async ({ input }) => createAppMediaExecutor().listSeries(input ?? {})),

  createSeries: authedProcedure
    .input(
      z.object({
        title: z.string().min(1).max(120),
        description: z.string().max(2000).optional(),
        styleSlug: z.string().optional(),
        sessionId: z.string().min(1).optional(),
      }),
    )
    .mutation(async ({ input }) => createAppMediaExecutor().createSeries(input)),

  listEpisodes: authedProcedure
    .input(
      z
        .object({
          seriesId: z.string().min(1).optional(),
          seasonId: z.string().min(1).optional(),
          sessionId: z.string().min(1).optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => createAppMediaExecutor().listEpisodes(input ?? {})),

  createEpisode: authedProcedure
    .input(
      z.object({
        seasonId: z.string().min(1).optional(),
        seriesId: z.string().min(1).optional(),
        title: z.string().max(120).optional().default(""),
        synopsis: z.string().max(4000).optional(),
        episodeNumber: z.number().int().positive().optional(),
        sessionId: z.string().min(1).optional(),
      }),
    )
    .mutation(async ({ input }) => createAppMediaExecutor().createEpisode(input)),

  listSeriesAssets: authedProcedure
    .input(
      z.object({
        seriesId: z.string().min(1),
        kind: z.enum(["style", "scene", "shot"]).optional(),
      }),
    )
    .query(async ({ input }) => createAppMediaExecutor().listSeriesAssets(input)),

  createSeriesAsset: authedProcedure
    .input(
      z.object({
        seriesId: z.string().min(1),
        kind: z.enum(["style", "scene", "shot"]),
        name: z.string().min(1).max(120),
        alias: z.string().max(200).optional(),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .mutation(async ({ input }) => createAppMediaExecutor().createSeriesAsset(input)),

  linkSeriesAsset: authedProcedure
    .input(
      z.object({
        episodeId: z.string().min(1).optional(),
        sessionId: z.string().min(1).optional(),
        assetId: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => createAppMediaExecutor().linkSeriesAsset(input)),

  unlinkSeriesAsset: authedProcedure
    .input(
      z.object({
        episodeId: z.string().min(1).optional(),
        sessionId: z.string().min(1).optional(),
        assetId: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => createAppMediaExecutor().unlinkSeriesAsset(input)),

  promoteCharacterToSeries: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        characterId: z.string().min(1).optional(),
      }),
    )
    .mutation(async ({ input }) => createAppMediaExecutor().promoteCharacterToSeries(input)),

  listAssets: authedProcedure
    .input(
      z
        .object({
          scope: z.enum(["all", "public", "project"]).optional(),
          category: z.string().optional(),
          mediaType: z.enum(["all", "image", "video", "audio", "document"]).optional(),
          projectId: z.string().optional(),
          q: z.string().optional(),
          subdirPrefix: z.string().optional(),
          skip: z.number().int().min(0).optional(),
          take: z.number().int().min(1).max(200).optional(),
          sessionId: z.string().min(1).optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => createAppMediaExecutor().listAssets(input ?? {})),

  addToAssetLibrary: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().min(1),
        category: z
          .enum([
            "reference",
            "scene",
            "storyboard",
            "style",
            "character",
            "effect",
            "document",
            "music",
          ])
          .optional(),
        scope: z.enum(["public", "project"]).optional(),
        projectId: z.string().optional(),
        subdir: z.string().max(120).optional(),
      }),
    )
    .mutation(async ({ input }) => createAppMediaExecutor().addToAssetLibrary(input)),
};
