"use client";

/**
 * 系列 / 季 / 集 / 角色库 组织者的逻辑层（FR-SR-01/02/03，#2508）。规范 17 + 硬闸 S3：
 * 视图层不得直接调 tRPC，必须经 controller —— SeriesOrganizer.tsx 只消费返回的字段与动作。
 * 本文件集中消费 series.* 全部分支（list/create/update/delete + seasons + episodes + byProject/assignProject +
 * 角色库全分支 + seriesGeneration 的 seasonGenerationProgress/batchGenerateSeason），满足 trpc-surface-executors 判据。 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTRPC } from "~/trpc/react";
import { useToast } from "~/components/studio/ToastProvider";
import { runAsyncAction } from "~/lib/async-action";
import { downloadJson } from "~/lib/browser-io";
import { errorText } from "~/lib/error-message";
import type { SeriesOrganizerController } from "./use-series-organizer-parts";

export type { CharacterPatch, SeriesOrganizerController } from "./use-series-organizer-parts";

export function useSeriesOrganizer(projectId?: string): SeriesOrganizerController {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const toast = useToast();

  /* 失败反馈的唯一出口（#4233）：本 hook 的全部 mutation 此前只有 onSuccess——请求
   * 失败（dev server 重启 / DB busy / 网络抖动）时界面毫无反应，删除看似成功但列表
   * 还在、整季批量生成看似开始但永远没有进度。文案走 errorText（§10.7.1 唯一出口，
   * 网络层原文会被翻译成人话），通道与 use-queue-monitor 同款走 ToastProvider。 */
  const reportFailure = (action: string) => (error: unknown) => {
    toast.error(errorText(error, action));
  };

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
  const invalidateSeasonProgress = () => {
    void qc.invalidateQueries(
      trpc.seriesGeneration.seasonGenerationProgress.queryFilter({ seasonId: seasonId ?? "" }),
    );
  };

  const createSeries = useMutation(
    trpc.series.create.mutationOptions({
      onSuccess: invalidateSeries,
      onError: reportFailure("创建系列失败"),
    }),
  );
  const updateSeries = useMutation(
    trpc.series.update.mutationOptions({
      onSuccess: invalidateSeries,
      onError: reportFailure("重命名系列失败"),
    }),
  );
  const deleteSeries = useMutation(
    trpc.series.delete.mutationOptions({
      onSuccess: () => {
        invalidateSeries();
        setSeriesId(null);
        setSeasonId(null);
      },
      onError: reportFailure("删除系列失败"),
    }),
  );

  const createSeason = useMutation(
    trpc.series.createSeason.mutationOptions({
      onSuccess: () => {
        if (seriesId !== null && seriesId !== "") {
          invalidateSeasons(seriesId);
        }
      },
      onError: reportFailure("创建季失败"),
    }),
  );
  const updateSeason = useMutation(
    trpc.series.updateSeason.mutationOptions({
      onSuccess: () => {
        if (seriesId !== null && seriesId !== "") {
          invalidateSeasons(seriesId);
        }
      },
      onError: reportFailure("重命名季失败"),
    }),
  );
  const deleteSeason = useMutation(
    trpc.series.deleteSeason.mutationOptions({
      onSuccess: () => {
        if (seriesId !== null && seriesId !== "") {
          invalidateSeasons(seriesId);
        }
        setSeasonId(null);
      },
      onError: reportFailure("删除季失败"),
    }),
  );

  const createEpisode = useMutation(
    trpc.series.createEpisode.mutationOptions({
      onSuccess: () => {
        if (seasonId !== null && seasonId !== "") {
          invalidateEpisodes(seasonId);
        }
      },
      onError: reportFailure("创建集失败"),
    }),
  );
  const updateEpisode = useMutation(
    trpc.series.updateEpisode.mutationOptions({
      onSuccess: () => {
        if (seasonId !== null && seasonId !== "") {
          invalidateEpisodes(seasonId);
        }
      },
      onError: reportFailure("重命名集失败"),
    }),
  );
  const deleteEpisode = useMutation(
    trpc.series.deleteEpisode.mutationOptions({
      onSuccess: () => {
        if (seasonId !== null && seasonId !== "") {
          invalidateEpisodes(seasonId);
        }
        setEpisodeId(null);
      },
      onError: reportFailure("删除集失败"),
    }),
  );

  const assignProject = useMutation(
    trpc.series.assignProject.mutationOptions({
      onSuccess: invalidateCurrent,
      onError: reportFailure("集归属到当前项目失败"),
    }),
  );

  // ── 系列角色库（FR-SR-03）──────────────────────────────
  const createCharacterMut = useMutation(
    trpc.series.createCharacter.mutationOptions({
      onSuccess: () => {
        if (seriesId !== null && seriesId !== "") {
          invalidateCharacters(seriesId);
        }
      },
      onError: reportFailure("创建角色失败"),
    }),
  );
  const updateCharacterMut = useMutation(
    trpc.series.updateCharacter.mutationOptions({
      onSuccess: () => {
        if (seriesId !== null && seriesId !== "") {
          invalidateCharacters(seriesId);
        }
      },
      onError: reportFailure("保存角色失败"),
    }),
  );
  const deleteCharacterMut = useMutation(
    trpc.series.deleteCharacter.mutationOptions({
      onSuccess: () => {
        if (seriesId !== null && seriesId !== "") {
          invalidateCharacters(seriesId);
        }
        if (episodeId !== null && episodeId !== "") {
          invalidateEpisodeChars(episodeId);
        }
      },
      onError: reportFailure("删除角色失败"),
    }),
  );
  const linkCharacterMut = useMutation(
    trpc.series.linkCharacter.mutationOptions({
      onSuccess: (_data, vars) => {
        if (episodeId !== null && episodeId !== "") {
          invalidateEpisodeChars(episodeId);
        }
        invalidateCharacterEpisodes(vars.characterId);
      },
      onError: reportFailure("关联角色到集失败"),
    }),
  );
  const unlinkCharacterMut = useMutation(
    trpc.series.unlinkCharacter.mutationOptions({
      onSuccess: (_data, vars) => {
        if (episodeId !== null && episodeId !== "") {
          invalidateEpisodeChars(episodeId);
        }
        invalidateCharacterEpisodes(vars.characterId);
      },
      onError: reportFailure("解除角色与集的关联失败"),
    }),
  );
  const promoteMut = useMutation(
    trpc.series.promoteFromProduction.mutationOptions({
      onSuccess: () => {
        if (seriesId !== null && seriesId !== "") {
          invalidateCharacters(seriesId);
        }
        if (episodeId !== null && episodeId !== "") {
          invalidateEpisodeChars(episodeId);
        }
      },
      onError: reportFailure("把项目角色提升进系列库失败"),
    }),
  );
  const injectMut = useMutation(
    trpc.series.injectToProduction.mutationOptions({
      onSuccess: invalidateCurrent,
      onError: reportFailure("把系列角色注入项目失败"),
    }),
  );

  // ── 整季生成（FR-SR-04 ①②）────────────────────────────
  const batchGenerateMut = useMutation(
    trpc.seriesGeneration.batchGenerateSeason.mutationOptions({
      onSuccess: invalidateSeasonProgress,
      onError: reportFailure("整季生成启动失败"),
    }),
  );

  return {
    seriesList: seriesList.data,
    seasons: seasons.data,
    episodes: episodes.data,
    currentEp: currentEp.data,
    characters: characterList.data,
    episodeCharacters: episodeChars.data,
    characterEpisodes: charEpisodes.data,
    seasonProgress: seasonProgressQuery.data,
    batchGenerating: batchGenerateMut.isPending,
    createSeasonPending: createSeason.isPending,
    createEpisodePending: createEpisode.isPending,
    workflows: workflowList.data?.workflows.map((w) => ({ id: w.id, name: w.name })),
    inspectedCharacterId,
    seriesId,
    seasonId,
    episodeId,
    selectSeries: (id) => {
      setSeriesId(id);
      setSeasonId(null);
      setEpisodeId(null);
    },
    selectSeason: (id) => {
      setSeasonId(id);
      setEpisodeId(null);
    },
    selectEpisode: (id) => {
      setEpisodeId(id);
    },
    createSeries: (title) => {
      createSeries.mutate({ title });
    },
    renameSeries: (id, title) => {
      updateSeries.mutate({ id, title });
    },
    deleteSeries: (id) => {
      deleteSeries.mutate({ id });
    },
    createSeason: (sid, title) => {
      createSeason.mutate({ seriesId: sid, title });
    },
    renameSeason: (id, title) => {
      updateSeason.mutate({ id, title });
    },
    deleteSeason: (id) => {
      deleteSeason.mutate({ id });
    },
    createEpisode: (sid, title) => {
      createEpisode.mutate({ seasonId: sid, title });
    },
    renameEpisode: (id, title) => {
      updateEpisode.mutate({ id, title });
    },
    updateEpisodeMeta: (id, patch) => {
      updateEpisode.mutate({ id, ...patch });
    },
    exportDeliveryManifest: async (sid) => {
      /* 异步动作反馈唯一出口 `runAsyncAction`；下载收口 `downloadJson`（§16.2.4.10 P5） */
      await runAsyncAction(
        async () => {
          const manifest = await qc.fetchQuery(
            trpc.series.exportDeliveryManifest.queryOptions({ seasonId: sid }),
          );
          downloadJson(manifest, `delivery-manifest-${sid}.json`);
        },
        {
          failureText: "导出交付清单失败",
          report: (kind, detail) => {
            if (kind === "err") {
              toast.error(detail);
            }
          },
        },
      );
    },
    deleteEpisode: (id) => {
      deleteEpisode.mutate({ id });
    },
    assignCurrentProject: (epid) => {
      if (projectId === undefined || projectId === "") {
        return;
      }
      assignProject.mutate({ episodeId: epid, projectId });
    },
    createCharacter: (sid, name) => {
      createCharacterMut.mutate({ seriesId: sid, name });
    },
    updateCharacter: (id, patch) => {
      updateCharacterMut.mutate({ id, ...patch });
    },
    deleteCharacter: (id) => {
      deleteCharacterMut.mutate({ id });
    },
    linkCharacter: (epid, cid) => {
      linkCharacterMut.mutate({ episodeId: epid, characterId: cid });
    },
    unlinkCharacter: (epid, cid) => {
      unlinkCharacterMut.mutate({ episodeId: epid, characterId: cid });
    },
    inspectCharacterEpisodes: (cid) => {
      setInspectedCharacterId(cid);
    },
    clearInspectedCharacter: () => {
      setInspectedCharacterId(null);
    },
    batchGenerateSeason: (workflowId) => {
      if (seasonId === null || seasonId === "") {
        return;
      }
      batchGenerateMut.mutate({ seasonId, workflowId });
    },
    promoteFromProduction: (pid) => {
      promoteMut.mutate({ projectId: pid });
    },
    injectToProduction: (pid) => {
      injectMut.mutate({ projectId: pid });
    },
  };
}
