/* sequential-await: 逐系列逐季顺序拉取以汇总全部集，不并发冲 DB */
/**
 * 应用内工坊目录执行器（系列 / 季·集 / 系列资产 / 资产库）。
 *
 * 供 MCP 的 `workshop_*` 工具与 `/api/trpc/workshop.*` 转接共用；底层直接构造
 * 同一个 appRouter 子集的 tRPC caller，复用既有系列 / 资产路由的归属校验与
 * 幂等语义，不新建存储、也不复制业务实现（ISSUE 7038）。
 */
import "server-only";

import { db } from "~/server/db";
import { productionRepository } from "~/lib/core/repository-production";
import { taskRepository } from "~/lib/core/repository-task";
import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";
import { assetRouter } from "~/server/api/routers/asset";
import { seriesRouter } from "~/server/api/routers/series";
import * as workshopRepo from "~/server/workshop/repository";
import { resolveOwnerUserId } from "~/server/workshop/production-bridge";
import { listSkillCatalog, listWorkflowCatalogForUser } from "~/server/api/workshop-catalog-lookup";
import type {
  AddToAssetLibraryInput,
  CreateEpisodeInput,
  CreateSeriesAssetInput,
  CreateSeriesInput,
  LinkSeriesAssetInput,
  ListAssetsInput,
  ListEpisodesInput,
  ListSeriesAssetsInput,
  ListSeriesInput,
  ListSkillsInput,
  ListWorkflowsInput,
  PromoteCharacterToSeriesInput,
} from "~/server/mcp/media-executor";

const catalogRouter = createTRPCRouter({ series: seriesRouter, asset: assetRouter });
const createCatalogCaller = createCallerFactory(catalogRouter);

async function userIdFor(sessionId?: string): Promise<string> {
  if (sessionId === undefined || sessionId === "") {
    return resolveOwnerUserId(null);
  }
  const state = await workshopRepo.getSession(sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${sessionId}`);
  }
  if (!state.projectId) {
    throw new Error("工坊会话未绑定应用项目（projectId 为空）");
  }
  const prod = await productionRepository.getByProjectId(state.projectId);
  if (!prod) {
    throw new Error(`工坊会话绑定的项目不存在：${state.projectId}`);
  }
  return prod.userId;
}

function callerFor(userId: string) {
  const headers = new Headers();
  return createCatalogCaller({
    db,
    headers,
    session: null,
    user: { id: userId, email: "", name: null },
  });
}

async function episodeIdOfSession(sessionId: string): Promise<string> {
  const state = await workshopRepo.getSession(sessionId);
  if (!state?.projectId) {
    throw new Error("工坊会话未绑定应用项目（projectId 为空），无法反查所属集");
  }
  const userId = await userIdFor(sessionId);
  const ep = await callerFor(userId).series.byProject({ projectId: state.projectId });
  if (!ep) {
    throw new Error(
      "该会话所在项目尚未挂载到任何集；请先 workshop_link_series_asset 传 episodeId 或给会话挂集",
    );
  }
  return ep.id;
}

export function createCatalogMediaMethods() {
  return {
    async listWorkflows(input: ListWorkflowsInput) {
      return listWorkflowCatalogForUser(await userIdFor(input.sessionId), input.kind);
    },

    async listSkills(input?: ListSkillsInput) {
      return listSkillCatalog(input);
    },

    async listSeries(input: ListSeriesInput = {}) {
      return callerFor(await userIdFor(input.sessionId)).series.list();
    },

    async createSeries(input: CreateSeriesInput) {
      return callerFor(await userIdFor(input.sessionId)).series.create({
        title: input.title,
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.styleSlug === undefined ? {} : { styleSlug: input.styleSlug }),
      });
    },

    async listEpisodes(input: ListEpisodesInput = {}) {
      const caller = callerFor(await userIdFor(input.sessionId));
      if (input.seasonId !== undefined && input.seasonId !== "") {
        return caller.series.episodes({ seasonId: input.seasonId });
      }
      let seriesIds: Array<string>;
      if (input.seriesId !== undefined && input.seriesId !== "") {
        seriesIds = [input.seriesId];
      } else {
        seriesIds = (await caller.series.list()).map((row) => row.id);
      }
      const out: Array<Record<string, unknown>> = [];
      for (const seriesId of seriesIds) {
        const seasons = await caller.series.seasons({ seriesId });
        for (const seasonRow of seasons) {
          const eps = await caller.series.episodes({ seasonId: seasonRow.id });
          out.push(...eps);
        }
      }
      return out;
    },

    async createEpisode(input: CreateEpisodeInput) {
      const caller = callerFor(await userIdFor(input.sessionId));
      let seasonId = input.seasonId;
      if (seasonId === undefined || seasonId === "") {
        if (input.seriesId === undefined || input.seriesId === "") {
          throw new Error("createEpisode 需要 seasonId 或 seriesId");
        }
        const seasons = await caller.series.seasons({ seriesId: input.seriesId });
        const first = seasons[0];
        if (first) {
          seasonId = first.id;
        } else {
          const created = await caller.series.createSeason({ seriesId: input.seriesId });
          if (!created) {
            throw new Error(`创建首季失败：${input.seriesId}`);
          }
          seasonId = created.id;
        }
      }
      return caller.series.createEpisode({
        seasonId,
        ...(input.episodeNumber === undefined ? {} : { episodeNumber: input.episodeNumber }),
        title: input.title,
        ...(input.synopsis === undefined ? {} : { synopsis: input.synopsis }),
      });
    },

    async listSeriesAssets(input: ListSeriesAssetsInput) {
      return callerFor(await resolveOwnerUserId(null)).series.seriesAssets(input);
    },

    async createSeriesAsset(input: CreateSeriesAssetInput) {
      return callerFor(await resolveOwnerUserId(null)).series.createSeriesAsset(input);
    },

    async linkSeriesAsset(input: LinkSeriesAssetInput) {
      const sessionId = input.sessionId;
      const episodeId =
        input.episodeId ??
        (sessionId === undefined || sessionId === ""
          ? undefined
          : await episodeIdOfSession(sessionId));
      if (episodeId === undefined || episodeId === "") {
        throw new Error("linkSeriesAsset 需要 episodeId 或 sessionId");
      }
      const userId =
        sessionId !== undefined && sessionId !== ""
          ? await userIdFor(sessionId)
          : await resolveOwnerUserId(null);
      return callerFor(userId).series.linkSeriesAsset({ episodeId, assetId: input.assetId });
    },

    async unlinkSeriesAsset(input: LinkSeriesAssetInput) {
      const sessionId = input.sessionId;
      const episodeId =
        input.episodeId ??
        (sessionId === undefined || sessionId === ""
          ? undefined
          : await episodeIdOfSession(sessionId));
      if (episodeId === undefined || episodeId === "") {
        throw new Error("unlinkSeriesAsset 需要 episodeId 或 sessionId");
      }
      const userId =
        sessionId !== undefined && sessionId !== ""
          ? await userIdFor(sessionId)
          : await resolveOwnerUserId(null);
      return callerFor(userId).series.unlinkSeriesAsset({ episodeId, assetId: input.assetId });
    },

    async promoteCharacterToSeries(input: PromoteCharacterToSeriesInput) {
      const state = await workshopRepo.getSession(input.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${input.sessionId}`);
      }
      if (!state.projectId) {
        throw new Error("工坊会话未绑定应用项目（projectId 为空）");
      }
      const userId = await userIdFor(input.sessionId);
      return callerFor(userId).series.promoteFromProduction({
        projectId: state.projectId,
        ...(input.characterId === undefined ? {} : { characterId: input.characterId }),
      });
    },

    async listAssets(input: ListAssetsInput = {}) {
      const caller = callerFor(await userIdFor(input.sessionId));
      return caller.asset.list({
        ...(input.category === undefined ? {} : { category: input.category }),
        ...(input.mediaType === undefined ? {} : { mediaType: input.mediaType }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.q === undefined ? {} : { q: input.q }),
        ...(input.scope === undefined ? {} : { scope: input.scope }),
        ...(input.skip === undefined ? {} : { skip: input.skip }),
        ...(input.subdirPrefix === undefined ? {} : { subdirPrefix: input.subdirPrefix }),
        ...(input.take === undefined ? {} : { take: input.take }),
      });
    },

    async addToAssetLibrary(input: AddToAssetLibraryInput) {
      const state = await workshopRepo.getSession(input.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${input.sessionId}`);
      }
      if (!state.projectId) {
        throw new Error("工坊会话未绑定应用项目（projectId 为空）");
      }
      const shot = state.shots.find((row) => row.id === input.shotId);
      if (!shot) {
        throw new Error(`镜头不存在：${input.shotId}`);
      }
      const userId = await userIdFor(input.sessionId);
      const projectId = input.projectId ?? state.projectId;
      const tasks = await taskRepository.findByProjectIdWithImages(projectId);
      const task = tasks.find(
        (row) =>
          row.status === "SUCCEEDED" &&
          (row.shotId === input.shotId ||
            row.images.some(
              (image) =>
                typeof image.localPath === "string" &&
                shot.imageUrl !== undefined &&
                image.localPath === shot.imageUrl,
            )),
      );
      if (!task) {
        throw new Error(
          "该镜头还没有可入库的已生成图片；先调用 workshop_generate_image / render 出图",
        );
      }
      return callerFor(userId).asset.createFromTask({
        taskId: task.id,
        scope: input.scope ?? "project",
        projectId,
        category: input.category ?? "storyboard",
        ...(input.subdir === undefined ? {} : { subdir: input.subdir }),
      });
    },
  };
}

export type CatalogMediaMethods = ReturnType<typeof createCatalogMediaMethods>;
