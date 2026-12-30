"use client";

/**
 * 系列 / 季 / 集 / 角色库 组织者的逻辑层（FR-SR-01/02/03）。规范 17 + 硬闸 S3：
 * 视图层不得直接调 tRPC，必须经 controller —— SeriesOrganizer.tsx 只消费返回的字段与动作。
 * 本文件集中消费 series.* 全部分支（list/create/update/delete + seasons + episodes + byProject/assignProject +
 * 角色库全分支 + seriesGeneration 的 seasonGenerationProgress/batchGenerateSeason），满足 trpc-surface-executors 判据。
 *
 * 实现按职责拆在同目录：选择状态与查询在 `use-series-organizer-queries.ts`，
 * 缓存失效在 `use-series-organizer-invalidation.ts`，全部 mutation 在
 * `use-series-organizer-mutations.ts`；本函数只做组装与返回 controller 形状。
 */

import type { SeriesOrganizerController } from "./use-series-organizer-parts";
import { useSeriesOrganizerQueries } from "./use-series-organizer-queries";
import { useSeriesInvalidation } from "./use-series-organizer-invalidation";
import {
  useSeriesCharacterMutations,
  useSeriesTreeMutations,
} from "./use-series-organizer-mutations";

export type { CharacterPatch, SeriesOrganizerController } from "./use-series-organizer-parts";
export type { SeriesQueryState, SeriesQueryStates } from "./use-series-organizer-queries";

export function useSeriesOrganizer(projectId?: string): SeriesOrganizerController {
  const queries = useSeriesOrganizerQueries(projectId);
  const invalidators = useSeriesInvalidation(projectId, queries.seasonId);
  const tree = useSeriesTreeMutations({
    seriesId: queries.seriesId,
    seasonId: queries.seasonId,
    projectId,
    setSeriesId: queries.setSeriesId,
    setSeasonId: queries.setSeasonId,
    setEpisodeId: queries.setEpisodeId,
    invalidators,
  });
  const characters = useSeriesCharacterMutations({
    seriesId: queries.seriesId,
    episodeId: queries.episodeId,
    invalidators,
  });

  return {
    ...(queries.seriesList === undefined ? {} : { seriesList: queries.seriesList }),
    ...(queries.seasons === undefined ? {} : { seasons: queries.seasons }),
    ...(queries.episodes === undefined ? {} : { episodes: queries.episodes }),
    currentEp: queries.currentEp,
    queryStates: queries.queryStates,
    characters: queries.characters,
    episodeCharacters: queries.episodeCharacters,
    characterEpisodes: queries.characterEpisodes,
    ...(queries.seasonProgress === undefined ? {} : { seasonProgress: queries.seasonProgress }),
    batchGenerating: tree.batchGenerating,
    createCharacterPending: characters.createCharacterPending,
    createSeriesPending: tree.createSeriesPending,
    createSeasonPending: tree.createSeasonPending,
    createEpisodePending: tree.createEpisodePending,
    ...(queries.workflows === undefined ? {} : { workflows: queries.workflows }),
    inspectedCharacterId: queries.inspectedCharacterId,
    seriesId: queries.seriesId,
    seasonId: queries.seasonId,
    episodeId: queries.episodeId,
    selectSeries: (id) => {
      queries.setSeriesId(id);
      queries.setSeasonId(null);
      queries.setEpisodeId(null);
    },
    selectSeason: (id) => {
      queries.setSeasonId(id);
      queries.setEpisodeId(null);
    },
    selectEpisode: (id) => {
      queries.setEpisodeId(id);
    },
    createSeries: tree.createSeries,
    renameSeries: tree.renameSeries,
    deleteSeries: tree.deleteSeries,
    createSeason: tree.createSeason,
    renameSeason: tree.renameSeason,
    deleteSeason: tree.deleteSeason,
    createEpisode: tree.createEpisode,
    renameEpisode: tree.renameEpisode,
    updateEpisodeMeta: tree.updateEpisodeMeta,
    exportDeliveryManifest: tree.exportDeliveryManifest,
    deleteEpisode: tree.deleteEpisode,
    assignCurrentProject: tree.assignCurrentProject,
    createCharacter: characters.createCharacter,
    updateCharacter: characters.updateCharacter,
    deleteCharacter: characters.deleteCharacter,
    linkCharacter: characters.linkCharacter,
    unlinkCharacter: characters.unlinkCharacter,
    inspectCharacterEpisodes: (cid) => {
      queries.setInspectedCharacterId(cid);
    },
    clearInspectedCharacter: () => {
      queries.setInspectedCharacterId(null);
    },
    batchGenerateSeason: tree.batchGenerateSeason,
    promoteFromProduction: characters.promoteFromProduction,
    injectToProduction: characters.injectToProduction,
  };
}
