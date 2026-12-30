"use client";

/**
 * 系列组织者的「系列树 / 角色库 / 整季生成」mutation 子 hook（use-series-organizer 的拆分件）：
 * 全部 series.* 与 seriesGeneration.* 写操作及其 onSuccess 失效 / onError toast 反馈。
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTRPC } from "~/trpc/react";
import { useToast } from "~/components/studio/panels/ToastProvider";
import { runAsyncAction } from "~/lib/async/async-action";
import { downloadJson } from "~/lib/browser-io";
import { errorText } from "~/lib/error-message";
import { emitAppEvent } from "~/lib/app-events";
import type { CharacterPatch } from "./use-series-organizer-parts";
import type { SeriesInvalidators } from "./use-series-organizer-invalidation";

/** 失败反馈的唯一出口：文案走 errorText，通道走 ToastProvider。 */
function makeReportFailure(toast: ReturnType<typeof useToast>) {
  return (action: string) => (error: unknown) => {
    toast.error(errorText(error, action));
  };
}

type SeriesTreeMutationsDeps = {
  invalidators: SeriesInvalidators;
  projectId?: string | undefined;
  seasonId: string | null;
  seriesId: string | null;
  setEpisodeId: (id: string | null) => void;
  setSeasonId: (id: string | null) => void;
  setSeriesId: (id: string | null) => void;
};

export function useSeriesTreeMutations({
  invalidators,
  projectId,
  seasonId,
  seriesId,
  setEpisodeId,
  setSeasonId,
  setSeriesId,
}: SeriesTreeMutationsDeps) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const toast = useToast();
  const reportFailure = makeReportFailure(toast);
  const {
    invalidateCurrent,
    invalidateEpisodes,
    invalidateSeasonProgress,
    invalidateSeasons,
    invalidateSeries,
  } = invalidators;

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
        invalidateCurrent();
        setSeriesId(null);
        setSeasonId(null);
        setEpisodeId(null);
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
        invalidateCurrent();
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
        invalidateCurrent();
        setSeasonId(null);
        setEpisodeId(null);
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
        invalidateCurrent();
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
        invalidateCurrent();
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

  const batchGenerateMut = useMutation(
    trpc.seriesGeneration.batchGenerateSeason.mutationOptions({
      onSuccess: invalidateSeasonProgress,
      onError: reportFailure("整季生成启动失败"),
    }),
  );

  return {
    batchGenerating: batchGenerateMut.isPending,
    createSeriesPending: createSeries.isPending,
    createSeasonPending: createSeason.isPending,
    createEpisodePending: createEpisode.isPending,
    createSeries: async (title: string): Promise<void> => {
      await createSeries.mutateAsync({ title });
    },
    renameSeries: async (id: string, title: string): Promise<void> => {
      await updateSeries.mutateAsync({ id, title });
    },
    deleteSeries: async (id: string): Promise<void> => {
      await deleteSeries.mutateAsync({ id });
    },
    createSeason: async (sid: string, title: string): Promise<void> => {
      await createSeason.mutateAsync({ seriesId: sid, title });
    },
    renameSeason: async (id: string, title: string): Promise<void> => {
      await updateSeason.mutateAsync({ id, title });
    },
    deleteSeason: async (id: string): Promise<void> => {
      await deleteSeason.mutateAsync({ id });
    },
    createEpisode: async (sid: string, title: string): Promise<void> => {
      await createEpisode.mutateAsync({ seasonId: sid, title });
    },
    renameEpisode: async (id: string, title: string): Promise<void> => {
      await updateEpisode.mutateAsync({ id, title });
    },
    updateEpisodeMeta: async (
      id: string,
      patch: { coverUrl?: string | null; synopsis?: string; targetDurationSec?: number | null },
    ): Promise<void> => {
      await updateEpisode.mutateAsync({ id, ...patch });
    },
    deleteEpisode: async (id: string): Promise<void> => {
      await deleteEpisode.mutateAsync({ id });
    },
    assignCurrentProject: (epid: string) => {
      if (projectId === undefined || projectId === "") {
        return;
      }
      assignProject.mutate({ episodeId: epid, projectId });
    },
    exportDeliveryManifest: async (sid: string) => {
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
    batchGenerateSeason: (workflowId: string) => {
      if (seasonId === null || seasonId === "") {
        return;
      }
      batchGenerateMut.mutate({ seasonId, workflowId });
    },
  };
}

type SeriesCharacterMutationsDeps = {
  episodeId: string | null;
  invalidators: SeriesInvalidators;
  seriesId: string | null;
};

export function useSeriesCharacterMutations({
  episodeId,
  invalidators,
  seriesId,
}: SeriesCharacterMutationsDeps) {
  const trpc = useTRPC();
  const toast = useToast();
  const reportFailure = makeReportFailure(toast);
  const {
    invalidateAllCharacterEpisodes,
    invalidateCharacterEpisodes,
    invalidateCharacters,
    invalidateCurrent,
    invalidateEpisodeChars,
  } = invalidators;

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
      onSuccess: (_data, vars) => {
        if (seriesId !== null && seriesId !== "") {
          invalidateCharacters(seriesId);
        }
        if (episodeId !== null && episodeId !== "") {
          invalidateEpisodeChars(episodeId);
        }
        invalidateCharacterEpisodes(vars.id);
      },
      onError: reportFailure("保存角色失败"),
    }),
  );
  const deleteCharacterMut = useMutation(
    trpc.series.deleteCharacter.mutationOptions({
      onSuccess: (_data, vars) => {
        if (seriesId !== null && seriesId !== "") {
          invalidateCharacters(seriesId);
        }
        if (episodeId !== null && episodeId !== "") {
          invalidateEpisodeChars(episodeId);
        }
        invalidateCharacterEpisodes(vars.id);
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
        invalidateAllCharacterEpisodes();
      },
      onError: reportFailure("把项目角色提升进系列库失败"),
    }),
  );
  const injectMut = useMutation(
    trpc.series.injectToProduction.mutationOptions({
      onSuccess: (_data, vars) => {
        invalidateCurrent();
        if (episodeId !== null && episodeId !== "") {
          invalidateEpisodeChars(episodeId);
        }
        emitAppEvent("project:production-changed", { projectId: vars.projectId });
      },
      onError: reportFailure("把系列角色注入项目失败"),
    }),
  );

  return {
    createCharacterPending: createCharacterMut.isPending,
    createCharacter: async (sid: string, name: string): Promise<void> => {
      await createCharacterMut.mutateAsync({ seriesId: sid, name });
    },
    updateCharacter: async (id: string, patch: CharacterPatch): Promise<void> => {
      await updateCharacterMut.mutateAsync({ id, ...patch });
    },
    deleteCharacter: async (id: string): Promise<void> => {
      await deleteCharacterMut.mutateAsync({ id });
    },
    linkCharacter: (epid: string, cid: string) => {
      linkCharacterMut.mutate({ episodeId: epid, characterId: cid });
    },
    unlinkCharacter: (epid: string, cid: string) => {
      unlinkCharacterMut.mutate({ episodeId: epid, characterId: cid });
    },
    promoteFromProduction: async (pid: string): Promise<void> => {
      await promoteMut.mutateAsync({ projectId: pid });
    },
    injectToProduction: async (pid: string): Promise<void> => {
      await injectMut.mutateAsync({ projectId: pid });
    },
  };
}
