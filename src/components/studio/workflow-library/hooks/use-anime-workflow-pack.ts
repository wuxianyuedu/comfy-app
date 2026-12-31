"use client";

/* 漫剧推荐包面板的业务逻辑层（规范 17 §17.2 第②层）：推荐目录 local_check + 下载导入，
 * 并保留只读候选扫描的一键导入口。视图只消费状态与回调；命中缺件在这里拦下。 */
import { useCallback, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import { errorText as describeError } from "~/lib/error-message";
import { useToast } from "~/components/studio/panels/ToastProvider";
import { useItemAction } from "~/components/ui/use-item-action";

export type AnimePackReadinessView = {
  disk: { free_gb: number | null; ok: boolean; required_gb: number };
  install_hint: string;
  missing_models: Array<string>;
  missing_nodes: Array<string>;
  runnable: boolean;
  vram: { available_gb: number | null; ok: boolean; required_gb: number };
};

export type AnimeRecommendedPackView = {
  description: string;
  downloadUrl: string;
  id: string;
  license: string;
  local_check: AnimePackReadinessView;
  mode: string | null;
  models: Array<string>;
  modelSizeGb: number;
  name: string;
  requiredNodes: Array<string>;
  role: "image" | "video" | "lipSync" | "tts";
  vramGb: number;
};

export type AnimePackCandidateView = {
  analysis: {
    dependencies: Array<string>;
    missingNodes: Array<string>;
    mode: string | null;
    ok: boolean;
    purpose: string;
    requiredNodes: Array<string>;
  };
  name: string;
  path: string;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "未知错误";
}

export const ANIME_ROLE_LABELS: Record<AnimeRecommendedPackView["role"], string> = {
  image: "图像",
  video: "视频",
  lipSync: "对口型",
  tts: "语音合成",
};

export function useAnimeWorkflowPack() {
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [busyPath, setBusyPath] = useState("");
  const { isBusy: isPackBusy, run: runPackAction } = useItemAction();
  const [defaultProjectId, setDefaultProjectId] = useState("");

  const candidatesQuery = useQuery({
    ...trpc.workflow.animePackCandidates.queryOptions(),
    refetchOnWindowFocus: false,
  });
  const catalogQuery = useQuery({
    ...trpc.workflow.animePackCatalog.queryOptions(),
    refetchOnWindowFocus: false,
  });
  const projectsQuery = useQuery({
    ...trpc.project.list.queryOptions(),
    refetchOnWindowFocus: false,
  });
  const importMutation = useMutation(trpc.workflow.create.mutationOptions());
  const importPackMutation = useMutation(trpc.workflow.importAnimePack.mutationOptions());

  const importPack = useCallback(
    async (candidate: AnimePackCandidateView) => {
      const mode = candidate.analysis.mode;
      if (mode === null) {
        toast.error("无法判定工作流模式", candidate.name);
        return;
      }
      if (candidate.analysis.missingNodes.length > 0) {
        toast.error("缺必需节点，未导入", candidate.analysis.missingNodes.join("、"));
        return;
      }
      setBusyPath(candidate.path);
      try {
        await importMutation.mutateAsync({
          modes: [mode],
          name: candidate.name,
          sourcePath: candidate.path,
        });
        toast.success("已导入工作流库", candidate.name);
        await queryClient.invalidateQueries(trpc.workflow.list.queryFilter());
        await candidatesQuery.refetch();
      } catch (error) {
        /* catch-ignore: 导入失败已通过 toast.error 向用户展示 */
        toast.error("导入失败", errorText(error));
      } finally {
        setBusyPath("");
      }
    },
    [candidatesQuery, importMutation, queryClient, toast, trpc],
  );

  const importRecommendedPack = useCallback(
    async (pack: AnimeRecommendedPackView) => {
      if (!pack.local_check.runnable) {
        toast.error("本机条件未满足，暂不能导入", pack.local_check.install_hint);
        return;
      }
      await runPackAction(pack.id, async () => {
        try {
          await importPackMutation.mutateAsync({
            id: pack.id,
            projectId: defaultProjectId === "" ? undefined : defaultProjectId,
          });
          toast.success(
            defaultProjectId === "" ? "已下载并导入工作流库" : "已下载、导入并设为项目默认工作流",
            pack.name,
          );
          await queryClient.invalidateQueries(trpc.workflow.list.queryFilter());
          if (defaultProjectId !== "") {
            await queryClient.invalidateQueries(trpc.project.workflowDefaults.queryFilter());
          }
          await catalogQuery.refetch();
        } catch (error) {
          /* catch-ignore: 下载导入失败已通过 toast.error 向用户展示 */
          toast.error("下载或导入失败", errorText(error));
        }
      });
    },
    [catalogQuery, defaultProjectId, importPackMutation, queryClient, runPackAction, toast, trpc],
  );

  return {
    busyPath,
    candidates: candidatesQuery.data ?? [],
    /** 扫描失败的可读原因（#6096：扫描失败 ≠ 没有可识别的漫剧工作流）。null = 没失败。 */
    error: candidatesQuery.isError
      ? describeError(candidatesQuery.error, "漫剧工作流包扫描失败")
      : null,
    catalog: catalogQuery.data?.packs ?? [],
    catalogError: catalogQuery.isError
      ? describeError(catalogQuery.error, "读取漫剧推荐包目录失败")
      : null,
    catalogLoading: catalogQuery.isLoading,
    defaultProjectId,
    setDefaultProjectId,
    projects: projectsQuery.data?.items ?? [],
    importPack,
    importRecommendedPack,
    isPackBusy,
    isLoading: candidatesQuery.isLoading,
    retry: () => {
      void candidatesQuery.refetch();
    },
    retryCatalog: () => {
      void catalogQuery.refetch();
    },
  };
}
