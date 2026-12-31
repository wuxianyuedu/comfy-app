"use client";

// ── 「工作流库「测试」直送」的两支定位（#6358）─────────────────────────────
// 从 useModelTest 拆出（主 hook 已贴着文件长度硬闸，这一族自成一事）：
// ① `workflowForLocate`：按 id 从全部候选里取目标工作流的模式声明，落位判据用它；
// ② `fallbackLocate`：目标没进候选（已停用 / 未封装 / 没挂标签）时，仍按它自己
//    的声明把测试页摆到那一格 —— 否则页面停在「选择一个模型开始测试」，用户
//    看不出发生了什么。原因文案由视图给（判据在 model-test-open-target）。

import { useCallback } from "react";

import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import { candidateValue, type TestCandidate } from "../model-test-config";
import { modelTestModeForWorkflow } from "../model-test-open-target";

/** 落位判据需要的目标工作流声明（模式缺失时给空数组；找不到时 found:false）。 */
export type WorkflowLocateDecl = Pick<
  WorkshopWorkflowOption,
  "encapsulationReady" | "id" | "modelTags" | "modes" | "taskType"
> & {
  defaultMode?: string;
  found?: boolean;
};

/** 控制器上「工作流库「测试」直送」那一支的读数（#6358）：全部候选 + 就绪位
 *  + 目标声明取数。单独成一个类型，视图侧与实现侧共用同一份形状。 */
export type ModelTestWorkflowTarget = {
  /** 未按用途 / 模式收窄的全部候选：落位要在它里面找目标（按收窄后的清单找，
   *  跨用途的条目会被误读成「没有候选」）。 */
  allCandidates: Array<TestCandidate>;
  /** 候选三份来源都已 settle（成功 / 失败都算）：落位判据要等这一刻，首帧空清
   *  单会被误读成「没有候选」。 */
  catalogReady: boolean;
  /** 按 id 取目标工作流的模式声明，取不到时给空声明（判据据 id / 标签 / 封装位定性）。 */
  workflowForLocate: (workflowId: string) => WorkflowLocateDecl;
};

export function useWorkflowLocate(
  allCandidates: ReadonlyArray<TestCandidate>,
  workflowsReady: boolean,
): ModelTestWorkflowTarget & {
  /** 兜底定位（给 useModelTestReprint 的 `fallbackLocate`）。 */
  fallbackLocate: (
    workflowId: string,
  ) => { kind: "image" | "video" | "chat"; mode: string; model: string } | null;
} {
  const workflowForLocate = useCallback(
    (workflowId: string): WorkflowLocateDecl => {
      const workflow = allCandidates.find(
        (candidate) => candidate.workflow?.id === workflowId,
      )?.workflow;
      if (workflow === undefined) {
        return {
          encapsulationReady: false,
          id: workflowId,
          modelTags: [],
          modes: [],
          found: false,
        };
      }
      return {
        ...workflow,
        defaultMode: workflow.taskType ?? workflow.modes[0] ?? "",
        found: true,
      };
    },
    [allCandidates],
  );

  const fallbackLocate = useCallback(
    (workflowId: string) => {
      const own = allCandidates.find((candidate) => candidate.workflow?.id === workflowId);
      if (own?.workflow === undefined) {
        return null;
      }
      return {
        kind: scenarioFromModeCode(own.workflow),
        mode: modelTestModeForWorkflow(own.workflow, ""),
        model: candidateValue(own),
      };
    },
    [allCandidates],
  );

  return {
    allCandidates: [...allCandidates],
    catalogReady: workflowsReady,
    fallbackLocate,
    workflowForLocate,
  };
}

/** 工作流代表的用途（由它的默认模式码推出；推不出按 image — 与
 *  `applyReprintPrefill` 的 sceneFromMode 兜底同一口径）。 */
function scenarioFromModeCode(workflow: WorkshopWorkflowOption): "image" | "video" | "chat" {
  const category: string = workflow.category;
  if (category === "video" || category === "chat") {
    return category;
  }
  return "image";
}
