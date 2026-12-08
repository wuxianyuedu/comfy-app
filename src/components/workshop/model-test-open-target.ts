// ── 工作流库「测试」直达的落位判据（#6358）────────────────────────────
// 工作流库详情点「测试」= 请求「打开测试模型页并选中这条工作流」。能不能落位
// 由三条判据决定，判据与报错文案都收在这份纯函数里（视图只渲染结论，不各写
// 一遍「为什么跳不过去」）。从 model-test-config 拆出：那份已贴着文件长度硬闸，
// 这一族是自成一事的一组判据。

import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";
import { sceneFromMode } from "~/lib/media/size-presets";

import {
  MODEL_TEST_KIND_LABELS,
  candidateModelName,
  defaultModeForKind,
  testCandidatesForKind,
  workflowSupportsMode,
  type ModelTestKind,
  type TestCandidate,
} from "./model-test-config";

/** 「测试」落位失败的三种原因（各带一句可直接展示的说明）。 */
export type ModelTestBlockReason = "no-model" | "not-encapsulated" | "no-candidate";

/** 落位结论：`ok: true` 即可跳转并预选。 */
export type ModelTestTarget =
  | { candidate: TestCandidate; kind: ModelTestKind; mode: string; ok: true }
  | { ok: false; reason: ModelTestBlockReason; reasonText: string };

/** 目标模式：请求里点名且工作流声明支持时用它；否则退回工作流的默认模式，
 *  再退回该用途的第一个生成类模式（`defaultModeForKind`）。 */
export function modelTestModeForWorkflow(
  workflow: Pick<WorkshopWorkflowOption, "modes" | "taskType"> & { defaultMode?: string },
  requestedMode: string,
): string {
  if (requestedMode !== "" && workflowSupportsMode(workflow, requestedMode)) {
    return requestedMode;
  }
  const fallback = workflow.defaultMode ?? workflow.modes[0] ?? workflow.taskType ?? "";
  const derived = defaultModeForKind(sceneFromMode(fallback));
  return derived !== "" && workflowSupportsMode(workflow, derived) ? derived : fallback;
}

/** 工作流 → 测试页的落位（#6358）。`candidates` 是**未按用途 / 模式收窄**的
 *  全量候选（配置 / 本地 / 远端三份来源的并集），三次过滤都在这份纯函数里：
 *  ① 挂了模型标签（同 `candidateModelName` 的口径）② 完成工坊封装 ③ 候选命中
 *  且声明了目标模式。诉求原文是「如果不能跳转要说明原因」，所以失败分支给的是
 *  **逐条**的人话，不是一句「不可用」。 */
export function modelTestTargetForWorkflow(args: {
  candidates: ReadonlyArray<TestCandidate>;
  mode: string;
  workflow: Pick<WorkshopWorkflowOption, "id" | "modes" | "taskType"> & { defaultMode?: string };
}): ModelTestTarget {
  const { candidates, workflow } = args;
  const mode = modelTestModeForWorkflow(workflow, args.mode);
  const kind = sceneFromMode(mode);
  const own = candidates.find((candidate) => candidate.workflow?.id === workflow.id);
  if (own === undefined || candidateModelName(own) === "") {
    return {
      ok: false,
      reason: "no-model",
      reasonText:
        "这条工作流没挂模型标签，测试模型页只测挂了模型的条目 —— 先在详情里挂一个模型标签。",
    };
  }
  if (!(own.workflow?.encapsulationReady ?? false)) {
    return {
      ok: false,
      reason: "not-encapsulated",
      reasonText:
        "这条工作流还没完成工坊封装，统一输入驱动不了它 —— 先在「编辑对外参数」页签把对外参数配完。",
    };
  }
  const candidate = testCandidatesForKind(kind, candidates).find(
    (entry) => entry.workflow?.id === workflow.id && workflowSupportsMode(entry.workflow, mode),
  );
  if (candidate === undefined) {
    return {
      ok: false,
      reason: "no-candidate",
      reasonText: `测试模型页没有这条工作流的「${MODEL_TEST_KIND_LABELS[kind]} · ${mode}」候选 —— 工作流可能已停用，或没声明该模式。`,
    };
  }
  return { candidate, kind, mode, ok: true };
}
