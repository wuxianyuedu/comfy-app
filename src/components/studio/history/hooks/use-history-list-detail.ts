"use client";

// ── 历史列表的详情查询与失败态（详情 / 工作流 IO / 模式契约 / 错误派生）─────
// 从 useHistoryList 拆出：详情弹层打开的目标、详情查询及其派生都在这里。

import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { useTRPC } from "~/trpc/react";

import { taskWorkflowId, workflowIOOfDetailFull } from "../history-detail-derive";
import { useHistoryListErrorState } from "./use-history-list-error-state";

/** 空 IO 表：引用恒定（未查到工作流时沿用同一个对象，不每次渲染造新的）。 */
const EMPTY_WORKFLOW_IO: WorkflowIOMap = {};

type ListQueryLike = {
  data: unknown;
  error: unknown;
  isError: boolean;
  refetch: () => unknown;
};

export function useHistoryListDetail(args: {
  listQuery: ListQueryLike;
  trpc: ReturnType<typeof useTRPC>;
}) {
  const { listQuery, trpc } = args;
  const [detailId, setDetailId] = useState<string | null>(null);

  const openDetail = useCallback((id: string) => {
    setDetailId(id);
  }, []);
  const closeDetail = useCallback(() => {
    setDetailId(null);
  }, []);

  const detailQ = useQuery(
    trpc.task.detail.queryOptions(
      { id: detailId ?? "" },
      { enabled: detailId !== null && detailId !== "" },
    ),
  );
  /* 详情直接派生自查询结果：detailId 切换时 isPending 自动为 true、data 为 null，
     open 清空逻辑不再需要本地镜像 state。 */
  const detail = detailQ.isSuccess ? detailQ.data : null;
  const detailLoading = detailQ.isPending;
  const {
    detailError,
    detailMissing,
    hasLoadedTasks,
    listError,
    listUnreachable,
    retryDetail,
    retryList,
  } = useHistoryListErrorState({ detailQuery: detailQ, listQuery });
  /* 参数可读名要按工作流 IO 的作者标签查 —— 任务行里只存了 pin 名
   *（`replace` / `aspect_ratio` / `megapixels`），那是 ComfyUI 的程序名。
   * 必须用 `workflow.detailFull`：它把落库的「勾选了哪个 pin」富化成带 label
   *（作者标签 > 本地化名 > pin 名）与默认值的条目，IO 预览显示的就是这一套；
   * 轻量 `workflow.detail` 只给原始列，label 为空 → 历史只能回落 pin 名，
   * 且没提交值的端口整行缺失。工作流已被删除时查询失败，
   * 这里保持空表，参数名如实显示 pin 名 —— 不编。 */
  const detailWorkflowId = detail ? taskWorkflowId(detail) : null;
  const ioQ = useQuery(
    trpc.workflow.detailFull.queryOptions(
      { id: detailWorkflowId ?? "" },
      { enabled: detailWorkflowId !== null && detailWorkflowId !== "" },
    ),
  );
  const workflowIO = useMemo<WorkflowIOMap>(
    () => (ioQ.isSuccess ? workflowIOOfDetailFull(ioQ.data) : EMPTY_WORKFLOW_IO),
    [ioQ.isSuccess, ioQ.data],
  );
  /* 模式契约注册表：详情弹窗按「任务模式 + 生效契约」枚举工坊对外口（与工坊
   * 封装页、工作流库画布卡片同一份口径）。只在打开详情时拉，列表态不空跑。 */
  const contractsQ = useQuery(
    trpc.llm.modeContractsGet.queryOptions(undefined, {
      enabled: detailId !== null && detailId !== "",
    }),
  );
  /* SAFETY: 类型断言已复核 */
  const modeContracts = (contractsQ.data?.contracts ?? null) as ReadonlyArray<ModeContract> | null;

  return {
    detailId,
    setDetailId,
    openDetail,
    closeDetail,
    detail,
    detailLoading,
    detailError,
    detailMissing,
    hasLoadedTasks,
    listError,
    listUnreachable,
    retryDetail,
    retryList,
    workflowIO,
    modeContracts,
  };
}
