// ── 模式契约的**输入口**（纯函数层，ISSUE #6455 从 `model-mode-contract.ts` 拆出）──
// 输入口类型表（label 一律取自 `workflow-exposed-params`）、自定义口形状、id 判定，
// 以及「增删 / 移动 / 必备 / 标签查重」这几组纯编辑操作。

import { clampInt } from "~/lib/clamp";
import {
  EXPOSED_PARAM_DISPLAY_LABEL,
  exposedCustomKindOf,
  type ExposedCustomKind,
} from "~/lib/workflow/workflow-exposed-params";

/* ── 模式契约注册表：每种模式的统一输入（可配置，工坊全局生效）──
 *
 * 上一版把「某种模式对外暴露什么」写死在代码里（exposedParamsForMode），
 * 用户没有地方调整。现在契约本身成为可配置实体：
 *   · 本地工作流按契约配「落点」（画布节点拖圆点 / 工坊封装视图呈现）——
 *     契约口 id 与落点编辑器同一套（prompt / negative / size / …）；
 *   · 远端模型按契约建适配器（统一输入 → 请求体字段；尺寸口在适配器层
 *     细分为宽高比 + 百万像素两个字段）。
 * 注册表只存**用户改过的模式**；未改过的模式回落内置默认
 * （exposedParamsForMode），保证升级零破坏。
 */

/** 模式契约的输入口类型（与画布落点编辑器的契约口同一套 id）。
 *
 *  label 一律取自 `~/lib/workflow-exposed-params` 的 `EXPOSED_PARAM_DISPLAY_LABEL`
 *  —— 契约口清单会在三处露面（本编辑器、工作流库「工坊封装」、工作流库「画布
 *  节点」的卡片列），各写一份字符串必然漂移（ISSUE #596：「尺寸」在一处带括号、
 *  另一处不带，读起来像两个口）。这里的 type 只做「契约 id → 展示名」的取值。 */
/* SAFETY: 类型断言已复核 */
export const MODE_CONTRACT_INPUT_TYPES = [
  { type: "prompt", label: EXPOSED_PARAM_DISPLAY_LABEL.prompt },
  { type: "negative", label: EXPOSED_PARAM_DISPLAY_LABEL.negative },
  { type: "size", label: EXPOSED_PARAM_DISPLAY_LABEL.size },
  { type: "duration", label: EXPOSED_PARAM_DISPLAY_LABEL.duration },
  /* 种子口（#942 抽卡纠偏）是内置口：exposedParamsForMode 对每个模式都产它，
   * 这里不同步认它的话，契约一旦走归一化 / 保存链路，seed 口会被静默过滤掉
   *（isModeContractInputId 判 false），编辑器里也看不到这一口。 */
  { type: "seed", label: EXPOSED_PARAM_DISPLAY_LABEL.seed },
  /* 角色 LoRA 口（FR-QA-02③ · #2622）：默认基线（mode-contract-defaults.json）
   * 已不带这两口，但类型仍要认 —— 作者可在契约编辑器里加回，存量覆盖里残留的
   * lora 口也要能照读（isModeContractInputId 判 false 会把口静默过滤掉）。 */
  { type: "lora-name", label: EXPOSED_PARAM_DISPLAY_LABEL["lora-name"] },
  {
    type: "lora-strength",
    label: EXPOSED_PARAM_DISPLAY_LABEL["lora-strength"],
  },
  {
    type: "reference-image",
    label: EXPOSED_PARAM_DISPLAY_LABEL["reference-image"],
  },
  { type: "first-frame", label: EXPOSED_PARAM_DISPLAY_LABEL["first-frame"] },
  { type: "last-frame", label: EXPOSED_PARAM_DISPLAY_LABEL["last-frame"] },
] as const;

export type ModeContractInputType = (typeof MODE_CONTRACT_INPUT_TYPES)[number]["type"];

const MODE_CONTRACT_INPUT_SET = new Set<string>(MODE_CONTRACT_INPUT_TYPES.map((t) => t.type));

export function isModeContractInputType(v: unknown): v is ModeContractInputType {
  return typeof v === "string" && MODE_CONTRACT_INPUT_SET.has(v);
}

export function modeContractInputLabel(type: ModeContractInputType): string {
  return MODE_CONTRACT_INPUT_TYPES.find((t) => t.type === type)?.label ?? type;
}

/* ── 自定义输入口 ──
 *
 * 预制口只有八类，作者想多要一个口（`style` / 某个接口特有的开关）就得改
 * 代码 —— 那正是这套注册表要消掉的事。自定义口把「加一个口」变成一次配置：起个名
 *  + 选一个**简单类型**，类型只决定 ① 工坊用什么控件录入；② 它接受哪一族的端口。
 *
 *  口 id 由系统生成、把类型编进去（`custom-<类型>-<序号>`）：类型是**结构信息**，
 *  它必须能被纯函数层（映射 / 封装 / 适配器）从 id 直接读出来 —— 契约口清单一路传
 *  下去时只带 id（见 `buildParamEntries` 的 `contractIds`），靠另一张表才能知道类型
 *  的话，自定义口在落点画布上会静默消失（`exposedClassOf` 认不出来即整口丢弃）。
 *  作者填的名字单独存在 `customInputs[].label` 里（见 `ModeContract.customInputs`）。 */

/** 自定义口的简单类型（文本 / 图片 / 数字）。 */
export type ModeContractCustomKind = ExposedCustomKind;

/** 自定义口的可选配置（默认值 / 范围 / 枚举 / 提示文案，ISSUE #5752）。
 *  字段全部可选：只有 `{ id, kind, label }` 的旧契约照常可读可写。 */
export type ModeContractCustomConfig = {
  defaultValue?: string;
  help?: string;
  max?: number;
  maxLength?: number;
  min?: number;
  options?: Array<string>;
  placeholder?: string;
  step?: number;
};

/** 一条自定义口的定义：id（含类型与序号）+ 作者填的展示名 + 可选配置。 */
export type ModeContractCustomInput = {
  /** 可选配置（默认值 / 范围 / 枚举 / 帮助文案）。 */
  config?: ModeContractCustomConfig | undefined;
  /** 契约口 id（`custom-<类型>-<序号>`；序号在契约内不与其它自定义口重复）。 */
  id: ModeContractInputId;
  /** 简单类型（恒与 id 里编的类型一致 —— 归一化时以 id 为准）。 */
  kind: ModeContractCustomKind;
  /** 展示名（作者填）。空名不留（归一化时丢弃）。 */
  label: string;
};

/** 契约口 id 的完整值域：8 个基础口 + 带序号的参考图 / LoRA 槽
 *  （`reference-image-2` / `lora-name-2` / `lora-strength-2`）+ 自定义口（`custom-<类型>-<序号>`）。
 *
 *  与适配器侧的 WorkshopInputType 是**两套 id**，别混用：适配器口按接口请求体
 *  分得更细（契约的「尺寸」在适配器层拆成 aspect-ratio + megapixels + multiple），
 *  契约口是工坊对用户的统一口径（尺寸 / 参考图 / 自定义）。 */
export type ModeContractInputId =
  | ModeContractInputType
  | `reference-image-${number}`
  | `lora-name-${number}`
  | `lora-strength-${number}`
  | `custom-${ModeContractCustomKind}-${number}`;

/** 自定义口 id 的简单类型（非自定义口返回 null）。
 *
 *  转发底层的 `exposedCustomKindOf`：自定义口这个概念在映射 / 封装层就已经存在
 *  （见 `exposedClassOf`），契约层不再自己解析一遍形状。 */
export function customInputKindOf(id: string | null | undefined): ModeContractCustomKind | null {
  return typeof id === "string" ? exposedCustomKindOf(id) : null;
}

/** 某个 id 是不是自定义口。 */
export function isCustomContractInputId(v: unknown): v is ModeContractInputId {
  return typeof v === "string" && exposedCustomKindOf(v) !== null;
}

export function isModeContractInputId(v: unknown): v is ModeContractInputId {
  if (typeof v !== "string") {
    return false;
  }
  if (isModeContractInputType(v)) {
    return true;
  }
  if (/^reference-image-\d+$/.test(v)) {
    return true;
  }
  if (/^lora-(?:name|strength)-\d+$/.test(v)) {
    return true;
  }
  return isCustomContractInputId(v);
}

/** 下一个可用的自定义口 id：序号在**整个契约的自定义口空间**里递增（不是每种类型
 *  各排一列）——不同类型的口共用序号，删掉一个口再加不会立刻复用同一个 id，指向
 *  已删口的落点线因此不会「复活成新口」（映射表按 id 存）。 */
export function nextCustomInputId(
  inputs: ReadonlyArray<ModeContractInputId>,
  kind: ModeContractCustomKind,
): ModeContractInputId {
  let max = 0;
  for (const id of inputs) {
    const matched = /^custom-[a-z]+-(?<index>\d+)$/.exec(id);
    if (matched) {
      max = Math.max(max, Number(matched.groups?.["index"]));
    }
  }
  return `custom-${kind}-${max + 1}`;
}

/** 移动一个输入口的位置（`delta` = -1 上移 / +1 下移）。
 *
 *  顺序就是工坊对外的参数顺序（数组下标即展示序号），所以调序必须作用在同一份
 *  `inputs` 数组上，而不是在视图层另存一份顺序 —— 两份顺序一定会走散。越界时
 *  返回原数组（调用方据此维持按钮可用性，见视图里的首尾禁用）。 */
export function moveContractInput(
  inputs: ReadonlyArray<ModeContractInputId>,
  id: ModeContractInputId,
  delta: number,
): Array<ModeContractInputId> {
  const from = inputs.indexOf(id);
  if (from === -1) {
    return [...inputs];
  }
  return moveContractInputTo(inputs, id, from + delta);
}

/** 将输入口移动到目标索引；只改顺序，不改 id / required / customInputs。 */
export function moveContractInputTo(
  inputs: ReadonlyArray<ModeContractInputId>,
  id: ModeContractInputId,
  targetIndex: number,
): Array<ModeContractInputId> {
  const from = inputs.indexOf(id);
  if (from === -1) {
    return [...inputs];
  }
  const to = clampInt(targetIndex, 0, inputs.length - 1);
  if (to === from) {
    return [...inputs];
  }
  const next = inputs.filter((_, i) => i !== from);
  next.splice(to, 0, id);
  return next;
}
