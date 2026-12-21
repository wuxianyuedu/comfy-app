"use client";

// 本地工作流候选的详情查询与**模式默认值**播种。
// 从 use-model-test 拆出（函数与文件长度约束）：这一簇只读
// `workflow.detailFull`（富化视图）并把 `workflowModeDefaults` 的结果缓存成
// memo——端口的 defaultValue 要取**图内当前控件值**，原始行里的 IO 列可能是
// 作者勾选时的旧存档（没有 defaultValue）。
// `workflowDefaultsReady`：详情 settle（成功 / 失败）前为 false，调用方在此
// 期间不摆任何默认（打开瞬间的「通用默认 → 工作流默认」闪烁即源于此）。

import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { parseWorkflowIOMap, type WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { errorText } from "~/lib/error-message";
import { useTRPC } from "~/trpc/react";

import { workflowModeDefaults } from "../model-test-defaults";
import type { ModelTestValues, TestCandidate } from "../model-test-config";

export function useWorkflowModeDefaults(
  selectedCandidate: TestCandidate | null,
  mode: string,
): {
  retryWorkflowDetail: () => void;
  workflowDefaults: ModelTestValues;
  workflowDefaultsReady: boolean;
  workflowDetailError: string | null;
  workflowDetailLoading: boolean;
  workflowIO: WorkflowIOMap | null;
} {
  const trpc = useTRPC();
  const workflowDetailQ = useQuery(
    trpc.workflow.detailFull.queryOptions(
      { id: selectedCandidate?.workflow?.id ?? "" },
      { enabled: selectedCandidate?.workflow !== undefined },
    ),
  );
  const workflowDefaults = useMemo<ModelTestValues>(() => {
    if (selectedCandidate?.workflow === undefined) {
      return {};
    }
    const detail = workflowDetailQ.data;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (detail === null || detail === undefined) {
      return {};
    }
    return workflowModeDefaults({ io: detail.workflowIO, mode, paramMap: detail.paramMap });
  }, [mode, selectedCandidate?.workflow, workflowDetailQ.data]);
  const workflowDefaultsReady =
    selectedCandidate?.workflow === undefined ||
    workflowDetailQ.isSuccess === true ||
    workflowDetailQ.isError === true;
  const workflowIO = useMemo<WorkflowIOMap | null>(() => {
    if (selectedCandidate?.workflow === undefined) {
      return null;
    }
    const detail = workflowDetailQ.data;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (detail === null || detail === undefined) {
      return null;
    }
    return parseWorkflowIOMap(detail.workflowIO);
  }, [selectedCandidate?.workflow, workflowDetailQ.data]);
  const workflowDetailLoading =
    selectedCandidate?.workflow !== undefined && workflowDetailQ.isLoading === true;
  const workflowDetailError =
    selectedCandidate?.workflow !== undefined && workflowDetailQ.isError === true
      ? errorText(workflowDetailQ.error, "工作流详情读取失败")
      : null;
  const retryWorkflowDetail = useCallback(() => {
    void workflowDetailQ.refetch();
  }, [workflowDetailQ]);
  return {
    workflowDefaults,
    workflowDefaultsReady,
    workflowDetailError,
    workflowDetailLoading,
    workflowIO,
    retryWorkflowDetail,
  };
}
