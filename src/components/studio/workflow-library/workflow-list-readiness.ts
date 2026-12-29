// 列表行「这条工作流能不能直接用」的判据（规范 17 §17.2 第①层，纯函数无 React / 无 IO）。
// 两个条件**同时**成立才给绿 ✓：① 对外参数已配置（封装状态 ready）② 已挂模型标签。
// 此前只判 ①，没挂模型的工作流行也打 ✓、看起来「可以直接用」—— 模型没配时一律
// 回落 ！，并把两类缺口一起写进悬停提示。

import type { EncapsulationStatus } from "~/lib/workshop/workshop-encapsulation-status";

export type WorkflowListReadiness = {
  /** 悬停提示全文：就绪时说明两项都配好了，未就绪时逐条列缺口。 */
  hint: string;
  /** 缺什么的可读清单（都齐时为空数组）。 */
  missing: Array<string>;
  /** 对外参数与模型都配好了才为真（列表行的绿 ✓）。 */
  ready: boolean;
};

type WorkflowListReadinessInput = {
  encapsulation: Pick<EncapsulationStatus, "entries" | "missingLabels" | "ready" | "resolvedCount">;
  modelTags?: ReadonlyArray<string> | undefined;
};

/** 一条工作流在列表行上的就绪判据：ready = 对外参数已配置 且 模型已配置。 */
export function workflowListReadiness(args: WorkflowListReadinessInput): WorkflowListReadiness {
  const { encapsulation, modelTags } = args;
  const tags = modelTags ?? [];
  const missing: Array<string> = [];
  if (!encapsulation.ready) {
    missing.push(
      `对外参数未配置：${encapsulation.missingLabels.join("、") || "提示词口未落到端口"}`,
    );
  }
  if (tags.length === 0) {
    missing.push("模型未配置：未挂模型标签，先在详情里挂一个模型标签");
  }
  if (missing.length > 0) {
    return { hint: missing.join("；"), missing, ready: false };
  }
  return {
    hint: `对外参数已配置（${encapsulation.resolvedCount}/${encapsulation.entries.length}）· 模型已配置（${tags.join("、")}）`,
    missing,
    ready: true,
  };
}
