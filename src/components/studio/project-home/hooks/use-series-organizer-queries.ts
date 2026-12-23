"use client";

/**
 * 系列组织者的「选择状态与查询」子 hook（use-series-organizer 的拆分件）：
 * 当前选中的系列 / 季 / 集 / 查看引用集的角色，以及 series.* / workflow.list 的查询。
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "~/trpc/react";

export function useSeriesOrganizerQueries(projectId?: string) {
  const trpc = useTRPC();
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const [seasonId, setSeasonId] = useState<string | null>(null);
  const [episodeId, setEpisodeId] = useState<string | null>(null);
  const [inspectedCharacterId, setInspectedCharacterId] = useState<string | null>(null);

  const seriesList = useQuery(trpc.series.list.queryOptions());
  const seasons = useQuery(
    trpc.series.seasons.queryOptions(
      { seriesId: seriesId ?? "" },
      { enabled: seriesId !== null && seriesId !== "" },
    ),
  );
  const episodes = useQuery(
    trpc.series.episodes.queryOptions(
      { seasonId: seasonId ?? "" },
      { enabled: seasonId !== null && seasonId !== "" },
    ),
  );
  const currentEp = useQuery(
    trpc.series.byProject.queryOptions(
      { projectId: projectId ?? "" },
      { enabled: projectId !== undefined && projectId !== "" },
    ),
  );
  const characterList = useQuery(
    trpc.series.characters.queryOptions(
      { seriesId: seriesId ?? "" },
      { enabled: seriesId !== null && seriesId !== "" },
    ),
  );
  const episodeChars = useQuery(
    trpc.series.episodeCharacters.queryOptions(
      { episodeId: episodeId ?? "" },
      { enabled: episodeId !== null && episodeId !== "" },
    ),
  );
  const charEpisodes = useQuery(
    trpc.series.characterEpisodes.queryOptions(
      { characterId: inspectedCharacterId ?? "" },
      { enabled: inspectedCharacterId !== null && inspectedCharacterId !== "" },
    ),
  );
  const seasonProgressQuery = useQuery(
    trpc.seriesGeneration.seasonGenerationProgress.queryOptions(
      { seasonId: seasonId ?? "" },
      { enabled: seasonId !== null && seasonId !== "" },
    ),
  );
  const workflowList = useQuery(trpc.workflow.list.queryOptions(undefined));

  return {
    seriesList: seriesList.data,
    seasons: seasons.data,
    episodes: episodes.data,
    currentEp: currentEp.data,
    characters: characterList.data,
    episodeCharacters: episodeChars.data,
    characterEpisodes: charEpisodes.data,
    seasonProgress: seasonProgressQuery.data,
    workflows: workflowList.data?.workflows.map((w) => ({ id: w.id, name: w.name })),
    inspectedCharacterId,
    seriesId,
    seasonId,
    episodeId,
    setSeriesId,
    setSeasonId,
    setEpisodeId,
    setInspectedCharacterId,
  };
}
