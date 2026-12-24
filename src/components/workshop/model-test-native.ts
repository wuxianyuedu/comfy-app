// ── 测试模型 · 工作流原生 IO 参数的纯逻辑 ───────────────────────────────
// 「原生 IO」输入方式直接以工作流的 workflowIO 为口径：表单键是 ioKey
//（`nodeId::kind::name`），生成时把非空值折成 workflowInputs 三元组，
// 不经模式契约 / 适配器映射。这里只放纯函数，UI 与运行器共用同一份组装。

import {
  getMissingRequiredInputs,
  ioLabel,
  resolveEntrySeedMode,
  toWorkflowInputsPayload,
  type WorkflowIOMap,
} from "~/components/studio/workflow/workflow-io.ts";
import { seedModeOverrides } from "~/components/studio/project-canvas/CanvasNode/helpers";

/** 原生 IO 表单的 seed 四态初值：按当前模式解析每个 seed 类端口的生效值。 */
export function seedModesForNativeIO(io: WorkflowIOMap, mode: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [ioKey, entry] of Object.entries(io)) {
    const seedMode = resolveEntrySeedMode(entry, mode);
    if (seedMode !== undefined && seedMode !== "") {
      out[ioKey] = seedMode;
    }
  }
  return out;
}

/** 必填但为空的 workflowIO 输入展示名（与统一输入的缺参提示同一句式）。 */
export function missingNativeRequiredLabels(
  io: WorkflowIOMap,
  values: Record<string, unknown>,
  mode: string,
): Array<string> {
  const allPins = Object.values(io);
  return getMissingRequiredInputs(io, values, mode).map((ioKey) => {
    const entry = io[ioKey];
    return entry === undefined ? ioKey : ioLabel(entry, allPins);
  });
}

/** 原生 IO 表单值 → 本地生成载荷（端口三元组 + seed 四态覆盖）。 */
export function buildNativeWorkflowInputs(
  io: WorkflowIOMap,
  values: Record<string, unknown>,
  seedModes: Record<string, string> = {},
): Array<{ name: string; nodeId: string; value: unknown }> {
  return [...toWorkflowInputsPayload(io, values), ...seedModeOverrides(io, seedModes)];
}
