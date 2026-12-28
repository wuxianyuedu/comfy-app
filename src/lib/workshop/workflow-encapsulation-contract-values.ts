/* ── 对外值 → 契约口值（工坊封装层拆件，纯函数）──
 *
 * 原住在 workflow-encapsulation.ts 的 `toContractValues`：为避免单函数圈复杂度超阈，
 * 按「基础文本 / 尺寸 / 图片帧 / 时长种子 / 自定义口」拆成小 helper，行为逐字保留。
 */
import {
  normalizeSizeSpec,
  sceneFromMode,
  sizeSpecToWxH,
  type SizePresetTable,
} from "~/lib/media/size-presets";
import { isVideoMode } from "~/lib/workflow/workflow-exposed-params";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { durationValueFor } from "./workflow-encapsulation-duration";
import { assignLoraContractValues } from "./workflow-encapsulation-loras";
import type { WorkshopExposedValues } from "./workflow-encapsulation-types";

/** 一条「控件 → 契约字段」映射项；公开签名（`ToContractValuesArgs`）引用它 ⇒ 导出。 */
export type ContractEntry = { cls: string; id: string };

export type ToContractValuesArgs = {
  entries: ReadonlyArray<ContractEntry>;
  io: WorkflowIOMap;
  mode: string | null;
  resolved: Record<string, string | null>;
  /** 生效的尺寸表：宽高按它查，不再用编译进包的默认快照。 */
  table: SizePresetTable;
  values: WorkshopExposedValues;
  warnings: Array<string>;
};

/** 负向词的去向：
 *  - 有负向口（`resolved.negative` 有线）→ 原样落到负向口；
 *  - 没有负向口（模型 / 工作流不接负向条件）→ 丢掉负面词，在 `warnings` 里说明「未生效」：
 *    扩散模型的文本编码器不吃「无X」式否定，把它折进正向词等于主动喂进要避开的 token；
 *  - 正向词自己也没落点时不动 `out.negative`，由 `unmatched` 如实报「负向提示词」未落（不静默丢）。 */
function dropNegativeWhenUnlanded(
  out: Record<string, unknown>,
  values: WorkshopExposedValues,
  resolved: Record<string, string | null>,
  warnings: Array<string>,
): void {
  const negative = values.negativePrompt?.trim() ?? "";
  const negativeLands = typeof resolved.negative === "string" && resolved.negative !== "";
  const promptLands = typeof resolved.prompt === "string" && resolved.prompt !== "";
  if (negative === "" || negativeLands || !promptLands) {
    return;
  }
  delete out.negative;
  const count = negative.split(/[，,、;；\n]/).filter((item) => item.trim() !== "").length;
  warnings.push(
    `负向词未生效：当前工作流没有负向输入口，${count} 项负面词已丢弃（不会进入正向提示词）`,
  );
}

function assignFramesAndReferences(
  out: Record<string, unknown>,
  values: WorkshopExposedValues,
  mode: string | null,
  entries: ReadonlyArray<ContractEntry>,
): void {
  const refs = values.referenceImages ?? [];
  if (isVideoMode(mode)) {
    const firstFrame = values.firstFrame ?? refs[0];
    if (firstFrame !== undefined) {
      out["first-frame"] = firstFrame;
    }
    if (values.lastFrame !== undefined) {
      out["last-frame"] = values.lastFrame;
    }
  }
  const referenceIds: Array<string> = [];
  for (const entry of entries) {
    if (entry.cls === "reference-image") {
      referenceIds.push(entry.id);
    }
  }
  referenceIds.forEach((id, index) => {
    const ref = refs[index];
    if (ref !== undefined) {
      out[id] = ref;
    }
  });
}

function assignDuration(
  out: Record<string, unknown>,
  values: WorkshopExposedValues,
  io: WorkflowIOMap,
  resolved: Record<string, string | null>,
  mode: string | null,
): void {
  if (!isVideoMode(mode)) {
    return;
  }
  const duration = durationValueFor({ io, resolved, values });
  if (duration !== undefined) {
    out.duration = duration;
  }
}

function assignCustom(out: Record<string, unknown>, values: WorkshopExposedValues): void {
  for (const [id, value] of Object.entries(values.custom ?? {})) {
    out[id] = value;
  }
}

/** 工坊对外值 → 契约口 id → 值（映射层入参形状）。 */
export function toContractValues(args: ToContractValuesArgs): Record<string, unknown> {
  const { io, mode, values, resolved, entries, table, warnings } = args;
  const out: Record<string, unknown> = {};
  if (values.prompt !== undefined) {
    out.prompt = values.prompt;
  }
  if (values.negativePrompt !== undefined) {
    out.negative = values.negativePrompt;
  }
  dropNegativeWhenUnlanded(out, values, resolved, warnings);
  if (values.size !== undefined) {
    out.size = sizeSpecToWxH(normalizeSizeSpec(values.size), sceneFromMode(mode), table);
  }
  assignFramesAndReferences(out, values, mode, entries);
  assignDuration(out, values, io, resolved, mode);
  if (values.seed !== undefined) {
    out.seed = values.seed;
  }
  assignLoraContractValues(out, values, entries, warnings);
  assignCustom(out, values);
  return out;
}
