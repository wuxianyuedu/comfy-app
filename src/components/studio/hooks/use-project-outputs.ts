"use client";

// ── 项目画布输出：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载「某项目的全部生成产出」的 tRPC useQuery 与返回形状收窄。ProjectOutputs
// 视图只消费本 hook 的 controller，不再直接出现 `trpc.project.outputs` 的 options 调用。

import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { errorText } from "~/lib/error-message";
import { useTRPC } from "~/trpc/react";

export type ProjectOutputImage = {
  height: number | null;
  id: string;
  isCover: boolean;
  localPath: string;
  mediaType: string;
  seed: string | null;
  width: number | null;
};

export type ProjectOutputItem = {
  cfg: number | null;
  checkpoint: string | null;
  createdAt: string;
  id: string;
  images: Array<ProjectOutputImage>;
  negativePrompt: string | null;
  /** 来源任务（#2483 FR-QA-09）：重绘 / 放大的产物指回原任务；NULL = 常规提交。 */
  parentId: string | null;
  prompt: string | null;
  referenceImages: Array<string>;
  sampler: string | null;
  seed: string | null;
  size: string | null;
  status: string;
  steps: number | null;
  type: string;
  workflowName: string | null;
};

export type ProjectOutputsController = {
  /** 产出读取失败的可读原因（#6068 同族：读失败 ≠ 没有产出）。null = 没失败。 */
  error: string | null;
  /** 服务端还有更多产出（命中 take 上限时为 true）。 */
  hasMore: boolean;
  loading: boolean;
  loadMore: () => void;
  outputs: Array<ProjectOutputItem>;
  refetch: () => void;
  refetching: boolean;
  /** 服务端该项目的产出总数。 */
  total: number;
};

export function useProjectOutputs(projectId: string | null): ProjectOutputsController {
  const trpc = useTRPC();
  const [page, setPage] = useState<{ projectId: string | null; take: number }>({
    projectId,
    take: 500,
  });
  const take = page.projectId === projectId ? page.take : 500;
  const outputsQ = useQuery(
    trpc.project.outputs.queryOptions(
      { projectId: projectId ?? "", take },
      { enabled: projectId !== null && projectId !== "" },
    ),
  );

  // 服务端 createdAt 是 Date，视图层要字符串做时间轴展示；params 派生的
  // sampler/steps/cfg/checkpoint 是 unknown，逐项校验后收窄。
  const outputs = (outputsQ.data?.outputs ?? []).map<ProjectOutputItem>((output) => ({
    ...output,
    cfg: typeof output.cfg === "number" ? output.cfg : null,
    checkpoint: typeof output.checkpoint === "string" ? output.checkpoint : null,
    createdAt: String(output.createdAt),
    sampler: typeof output.sampler === "string" ? output.sampler : null,
    steps: typeof output.steps === "number" ? output.steps : null,
  }));

  const refetch = useCallback(() => {
    void outputsQ.refetch();
  }, [outputsQ]);
  const loadMore = useCallback(() => {
    setPage({ projectId, take: Math.min(take + 500, 2000) });
  }, [projectId, take]);

  return {
    error: outputsQ.isError ? errorText(outputsQ.error, "产出读取失败") : null,
    hasMore: outputsQ.data?.hasMore ?? false,
    loadMore,
    loading: outputsQ.isLoading,
    outputs,
    refetching: outputsQ.isFetching,
    refetch,
    total: outputsQ.data?.total ?? outputs.length,
  };
}
