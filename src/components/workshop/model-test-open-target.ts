// ── 工作流库「测试」直达的落位判据（#6358）────────────────────────────
// 工作流库详情点「测试」= 请求「打开测试模型页并选中这条工作流」。能不能落位
// 由三条判据决定，判据与报错文案都收在这份纯函数里（视图只渲染结论，不各写
// 一遍「为什么跳不过去」）。从 model-test-config 拆出：那份已贴着文件长度硬闸，
// 这一族是自成一事的一组判据。
//
// 三条判据里前两条（有没有挂模型标签 / 有没有完成工坊封装）在工作流库详情里
// 就判得出来 —— 这一组单独拆成 `modelTestPrecheckForWorkflow`，详情侧命中时
// 就地提示、不再跳到测试页（跳过去也选不到它，只是一次空跳）。测试页那份
// 落位判据仍复用它，直接带着旧 pending 进去时行为不变。

import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";
import { sceneFromMode } from "~/lib/media/size-presets";

import {
  MODEL_TEST_KIND_LABELS,
  defaultModeForKind,
  testCandidatesForKind,
  workflowSupportsMode,
  type ModelTestKind,
  type TestCandidate,
} from "./model-test-config";

/** 「测试」落位失败的原因（各带一句可直接展示的说明）。 */
export type ModelTestBlockReason =
  | "no-model"
  | "not-encapsulated"
  | "no-candidate"
  | "workflow-unavailable";

/** 本地可判定的两种失败原因（详情侧与测试页共用同一份判据与文案）。 */
export type ModelTestPrecheckReason = "no-model" | "not-encapsulated";

/** 本地前置校验结论：`ok: false` 即不必跳转，原因就地展示。 */
export type ModelTestPrecheck =
  | { ok: true }
  | { ok: false; reason: ModelTestPrecheckReason; reasonText: string };

/** 「没挂模型标签」的说明（唯一出处：详情侧提示与测试页横幅读同一句）。 */
export const MODEL_TEST_NO_MODEL_TEXT =
  "这条工作流没挂模型标签，测试模型页只测挂了模型的条目 —— 先在详情顶部的「模型标签」里挂一个模型标签。";

/** 「没完成工坊封装」的说明（同上，唯一出处）。 */
export const MODEL_TEST_NOT_ENCAPSULATED_TEXT =
  "这条工作流还没完成工坊封装，统一输入驱动不了它 —— 先在「编辑对外参数」页签把对外参数配完。";

/** 「工作流已不在本地清单」的说明（停用 / 删除 / 清单未刷新三者的共同出口）。 */
export const MODEL_TEST_WORKFLOW_UNAVAILABLE_TEXT =
  "这条工作流不在测试模型页的本地工作流清单里（可能已停用、已删除，或清单尚未刷新）—— 请先在测试模型页重试刷新工作流清单。";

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

/** 「测试」的**本地前置校验**：两条不需要候选清单就能判的原因。
 *  ① 没挂模型标签（空的标签名不算挂了）② 没完成工坊封装。命中即留在原界面
 *  给出原因，不发起跳转；`ok: true` 才轮到测试页判第三条（候选是否命中）。 */
export function modelTestPrecheckForWorkflow(args: {
  encapsulationReady: boolean;
  workflow: Pick<WorkshopWorkflowOption, "modelTags">;
}): ModelTestPrecheck {
  const tagged = args.workflow.modelTags.some((tag) => tag.trim() !== "");
  if (!tagged) {
    return { ok: false, reason: "no-model", reasonText: MODEL_TEST_NO_MODEL_TEXT };
  }
  if (!args.encapsulationReady) {
    return {
      ok: false,
      reason: "not-encapsulated",
      reasonText: MODEL_TEST_NOT_ENCAPSULATED_TEXT,
    };
  }
  return { ok: true };
}

/** 工作流 → 测试页的落位（#6358）。`candidates` 是**未按用途 / 模式收窄**的
 *  全量候选（配置 / 本地 / 远端三份来源的并集），三次过滤都在这份纯函数里：
 *  ① 挂了模型标签（同 `candidateModelName` 的口径）② 完成工坊封装 ③ 候选命中
 *  且声明了目标模式。前两条走 `modelTestPrecheckForWorkflow`（详情侧同一份）。
 *  诉求原文是「如果不能跳转要说明原因」，所以失败分支给的是**逐条**的人话，
 *  不是一句「不可用」。 */
export function modelTestTargetForWorkflow(args: {
  candidates: ReadonlyArray<TestCandidate>;
  mode: string;
  workflow: Pick<
    WorkshopWorkflowOption,
    "encapsulationReady" | "id" | "modelTags" | "modes" | "taskType"
  > & {
    defaultMode?: string;
    found?: boolean;
  };
}): ModelTestTarget {
  const { candidates, workflow } = args;
  if (workflow.found === false) {
    return {
      ok: false,
      reason: "workflow-unavailable",
      reasonText: MODEL_TEST_WORKFLOW_UNAVAILABLE_TEXT,
    };
  }
  const mode = modelTestModeForWorkflow(workflow, args.mode);
  const kind = sceneFromMode(mode);
  const precheck = modelTestPrecheckForWorkflow({
    encapsulationReady: workflow.encapsulationReady,
    workflow,
  });
  if (!precheck.ok) {
    return precheck;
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
