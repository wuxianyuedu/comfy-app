"use client";
/**
 * 系列组织者的「缓存失效」子 hook（use-series-organizer 的拆分件）：
 * 把每条查询的 invalidate 收成一组稳定命名的回调，供系列 / 角色 / 整季生成的
 * mutation onSuccess 复用。
 */
import { useQueryClient } from "@tanstack/react-query";
import { useTRPC } from "~/trpc/react";

export function useSeriesInvalidation(projectId?: string, seasonId?: string | null) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const invalidateSeries = () => {
    void qc.invalidateQueries(trpc.series.list.queryFilter());
  };
  const invalidateSeasons = (sid: string) => {
    void qc.invalidateQueries(trpc.series.seasons.queryFilter({ seriesId: sid }));
  };
  const invalidateEpisodes = (sid: string) => {
    void qc.invalidateQueries(trpc.series.episodes.queryFilter({ seasonId: sid }));
  };
  const invalidateCurrent = () => {
    if (projectId !== undefined && projectId !== "") {
      void qc.invalidateQueries(trpc.series.byProject.queryFilter({ projectId }));
    }
  };
  const invalidateCharacters = (sid: string) => {
    void qc.invalidateQueries(trpc.series.characters.queryFilter({ seriesId: sid }));
  };
  const invalidateEpisodeChars = (eid: string) => {
    void qc.invalidateQueries(trpc.series.episodeCharacters.queryFilter({ episodeId: eid }));
  };
  const invalidateCharacterEpisodes = (cid: string) => {
    void qc.invalidateQueries(trpc.series.characterEpisodes.queryFilter({ characterId: cid }));
  };
  const invalidateAllCharacterEpisodes = () => {
    void qc.invalidateQueries({ queryKey: trpc.series.characterEpisodes.queryKey() });
  };
  const invalidateSeasonProgress = () => {
    void qc.invalidateQueries(
      trpc.seriesGeneration.seasonGenerationProgress.queryFilter({ seasonId: seasonId ?? "" }),
    );
  };

  return {
    invalidateSeries,
    invalidateSeasons,
    invalidateEpisodes,
    invalidateCurrent,
    invalidateCharacters,
    invalidateEpisodeChars,
    invalidateCharacterEpisodes,
    invalidateAllCharacterEpisodes,
    invalidateSeasonProgress,
  };
}

export type SeriesInvalidators = ReturnType<typeof useSeriesInvalidation>;
