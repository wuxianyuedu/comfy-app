"use client";

/** 「代码成片」工作台的季控制器（FR-CF-08）：选季 / 拆集预览 / 逐集或整季入队 / 进度。
 *
 * 规范 17：取数与动作都在这一层，视图只消费控制器的字段与动作。
 * 季预览与落库仍走 `codefilm-client` 的薄封装；入队复用 `seriesGeneration.batchGenerateSeason`。 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import {
  previewSeason as previewSeasonRequest,
  renderSeason,
  type SeasonPreviewResult,
} from "~/lib/codefilm/codefilm-client";
import { errorMessage } from "~/lib/error-message";
import { useTRPC, type RouterOutputs } from "~/trpc/react";

export type SeasonProgressRow =
  RouterOutputs["seriesGeneration"]["seasonGenerationProgress"][number];

export type CodeFilmSeasonController = {
  busy: boolean;
  enqueueEpisode: (episodeNumber: number) => Promise<void>;
  enqueueSeason: () => Promise<void>;
  episodes: RouterOutputs["series"]["episodes"] | undefined;
  notice: string | null;
  preview: SeasonPreviewResult | null;
  previewSeason: () => Promise<void>;
  progress: Array<SeasonProgressRow> | undefined;
  seasonDraft: string;
  seasonId: string | null;
  seasons: RouterOutputs["series"]["seasons"] | undefined;
  selectSeason: (id: string) => void;
  selectSeries: (id: string) => void;
  selectWorkflow: (id: string) => void;
  seriesId: string | null;
  seriesList: RouterOutputs["series"]["list"] | undefined;
  setSeasonDraft: (text: string) => void;
  workflowId: string | null;
  workflows: Array<{ id: string; name: string }> | undefined;
};

type ParsedSeason = { ok: false } | { ok: true; value: unknown };

export function useCodeFilmSeason(): CodeFilmSeasonController {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [selectedSeriesId, setSelectedSeriesId] = useState<string | null>(null);
  const [selectedSeasonId, setSelectedSeasonId] = useState<string | null>(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [seasonDraft, setSeasonDraftState] = useState("");
  const [preview, setPreview] = useState<SeasonPreviewResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const seriesQ = useQuery(trpc.series.list.queryOptions());
  const seriesId = selectedSeriesId ?? seriesQ.data?.[0]?.id ?? null;
  const seasonsQ = useQuery({
    ...trpc.series.seasons.queryOptions({ seriesId: seriesId ?? "" }),
    enabled: seriesId !== null,
  });
  const seasonId = selectedSeasonId ?? seasonsQ.data?.[0]?.id ?? null;
  const episodesQ = useQuery({
    ...trpc.series.episodes.queryOptions({ seasonId: seasonId ?? "" }),
    enabled: seasonId !== null,
  });
  const workflowsQ = useQuery(trpc.workflow.list.queryOptions(undefined));
  const progressQ = useQuery({
    ...trpc.seriesGeneration.seasonGenerationProgress.queryOptions({ seasonId: seasonId ?? "" }),
    enabled: seasonId !== null,
  });
  const batchGenerate = useMutation(trpc.seriesGeneration.batchGenerateSeason.mutationOptions());

  const workflows = useMemo(
    () => workflowsQ.data?.workflows.map((workflow) => ({ id: workflow.id, name: workflow.name })),
    [workflowsQ.data?.workflows],
  );
  const workflowId = selectedWorkflowId ?? workflows?.[0]?.id ?? null;

  const selectSeries = useCallback((id: string) => {
    setSelectedSeriesId(id);
    setSelectedSeasonId(null);
    setPreview(null);
    setNotice(null);
  }, []);

  const selectSeason = useCallback((id: string) => {
    setSelectedSeasonId(id);
    setPreview(null);
    setNotice(null);
  }, []);

  const setSeasonDraft = useCallback((text: string) => {
    setSeasonDraftState(text);
    setPreview(null);
    setNotice(null);
  }, []);

  const parseDraft = useCallback((): ParsedSeason => {
    try {
      const value: unknown = JSON.parse(seasonDraft);
      return { ok: true, value };
    } catch {
      setNotice("季合同不是合法 JSON：先修好语法再操作");
      return { ok: false };
    }
  }, [seasonDraft]);

  const previewSeason = useCallback(async () => {
    const parsed = parseDraft();
    if (!parsed.ok) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await previewSeasonRequest(parsed.value);
      setPreview(result);
      setNotice(
        result.issues.length === 0
          ? `拆集预览通过：共 ${result.episodes.length} 集`
          : `拆集预览发现 ${result.issues.length} 项校验问题，修正后再入队`,
      );
    } catch (error) {
      /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
      setPreview(null);
      setNotice(errorMessage(error, "拆集预览失败"));
    } finally {
      setBusy(false);
    }
  }, [parseDraft]);

  const runEnqueue = useCallback(
    async (episodeNumber?: number) => {
      if (seasonId === null) {
        setNotice("先选择一季");
        return;
      }
      if (workflowId === null) {
        setNotice("先选择工作流");
        return;
      }
      const parsed = parseDraft();
      if (!parsed.ok) {
        return;
      }
      if (preview === null) {
        setNotice("先点「拆集预览」核对拆集表");
        return;
      }
      if (preview.issues.length > 0) {
        setNotice(`季合同仍有 ${preview.issues.length} 项校验问题，修正后再入队`);
        return;
      }
      setBusy(true);
      setNotice(null);
      try {
        const rendered = await renderSeason({ season: parsed.value, seasonId });
        const result = await batchGenerate.mutateAsync({
          seasonId,
          workflowId,
          ...(episodeNumber === undefined ? {} : { episodeNumber }),
        });
        const label = episodeNumber === undefined ? "整季" : `第 ${episodeNumber} 集`;
        setNotice(
          `${label}已入队：落库 ${rendered.episodesWritten.length} 集 / ${rendered.shotsWritten} 镜；` +
            `入队 ${result.enqueued} 镜（跳过已完成 ${result.skippedSucceeded}、` +
            `进行中 ${result.skippedActive}、无效 ${result.invalid}）`,
        );
        await queryClient.invalidateQueries(
          trpc.seriesGeneration.seasonGenerationProgress.queryFilter({ seasonId }),
        );
      } catch (error) {
        /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
        setNotice(
          errorMessage(error, episodeNumber === undefined ? "整季入队失败" : "单集入队失败"),
        );
      } finally {
        setBusy(false);
      }
    },
    [batchGenerate, parseDraft, preview, queryClient, seasonId, trpc, workflowId],
  );

  const enqueueEpisode = useCallback(
    async (episodeNumber: number) => {
      await runEnqueue(episodeNumber);
    },
    [runEnqueue],
  );

  const enqueueSeason = useCallback(async () => {
    await runEnqueue();
  }, [runEnqueue]);

  return {
    busy,
    enqueueEpisode,
    enqueueSeason,
    episodes: episodesQ.data,
    notice,
    preview,
    previewSeason,
    progress: progressQ.data,
    seasonDraft,
    seasonId,
    seasons: seasonsQ.data,
    selectSeason,
    selectSeries,
    selectWorkflow: setSelectedWorkflowId,
    seriesId,
    seriesList: seriesQ.data,
    setSeasonDraft,
    workflowId,
    workflows,
  };
}
