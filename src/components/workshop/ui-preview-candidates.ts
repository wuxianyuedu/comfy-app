// ── 截图预习用的示例候选（#6361）────────────────────────────────────────
// 「测试模型」左栏在开发机上通常一个候选都没有（要真导入工作流 / 配远端模型），
// 于是这一屏的形态改动（分组、页签、计数）没法截图核对。本模��只在
// `NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES` 存在时挂一份**示例**候选：
// 它替换的只是「有没有候选」这一格，取数 / 选中 / 生成链路一行不改，
// 没开环境变量时导出为空数组、行为与打开前完全一致。
//
// 为什么不是一次性脚本：截图入口 `pnpm screenshot` 起的是真应用，
// 每次核对形态都要重跑一遍「造候选」的话，那串命令就该有名字（§12.20）。
//
// 用法：
//   NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES=1 pnpm screenshot /workspace \
//     --click "button:has-text('测试模型')" --theme dark

import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import { MODEL_TEST_KINDS, type TestCandidate } from "./model-test-config";
import { modelTreeEntriesForKind, type ModelTreeEntry } from "./model-test-tree";

/** 示例工作流：同一模型的磁盘 / 官方 / 云端三副本 + 两条不同模型的工作流。
 *  `workflow` 给全，展开成叶子时才会带上来源与模式。 */
function workflow(
  id: string,
  modelName: string,
  modes: Array<string>,
  source: WorkshopWorkflowOption["source"],
): TestCandidate {
  return {
    baseUrl: null,
    kind: "image",
    local: true,
    name: modelName,
    workflow: {
      category: "image",
      encapsulationReady: true,
      id,
      modelTags: [modelName],
      modes,
      name: `${modelName}-${source}`,
      source,
    },
  };
}

const PREVIEW_CANDIDATES: ReadonlyArray<TestCandidate> = [
  workflow("preview-wf-1", "z-image", ["T2I", "I2I"], "disk"),
  workflow("preview-wf-2", "z-image", ["T2I"], "official"),
  workflow("preview-wf-3", "z-image", ["T2I"], "cloud"),
  workflow("preview-wf-4", "preview-image-a", ["T2I"], "disk"),
  { baseUrl: "https://preview.invalid/v1", kind: "chat", local: false, name: "preview-chat-a" },
  { baseUrl: "https://preview.invalid/v1", kind: "chat", local: false, name: "preview-chat-b" },
];

/** 开关关闭时返回空数组（调用点的分支因此恒不成立）。 */
export function previewCandidateEntries(): Array<ModelTreeEntry> {
  if (process.env["NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES"] === undefined) {
    return [];
  }
  return MODEL_TEST_KINDS.flatMap((kind) =>
    modelTreeEntriesForKind({
      adaptersByModel: undefined,
      candidates: PREVIEW_CANDIDATES.filter((candidate) => candidate.kind === kind),
      kind,
    }),
  );
}
