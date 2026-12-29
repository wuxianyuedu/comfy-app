// ── 模式契约注册表：每种模式的统一输入（纯函数层）──────────────────────
// 工坊对外只说「统一输入」，契约是**模式的**统一口径（每种模式对外暴露哪些口、
// 哪些口必备）；远端模型按接口请求体细分的那一侧（适配器）在同子域的
// `remote-model-adapter.ts`，两边的桥接在本文件的 `adapterInputsFromContract`。
//
// 拆件（ISSUE #6455）后本文件是**入口**：输入口那一族在 `mode-contract-inputs.ts`，
// 契约形状与入库注册表在 `mode-contract-shape.ts`，这里留「契约 → 展示 / 适配器」的
// 派生，并原样转出前两份 —— 消费方的 import 路径与出口名零改动。

import { upperToken } from "~/lib/upper-token";
import { exposedParamsForMode, loraClassOf } from "~/lib/workflow/workflow-exposed-params";
import type { SeedMode } from "~/lib/workflow/seed-mode";
import { isSizeSource, type SizeSource } from "~/lib/workflow/workflow-size-source";
import type { WorkshopInputType } from "~/lib/workshop/remote-model-adapter";
import {
  isModeContractInputId,
  isModeContractInputType,
  type ModeContractCustomConfig,
  type ModeContractCustomInput,
  type ModeContractInputId,
  type ModeContractInputType,
} from "./mode-contract-inputs";
import {
  modeContractInputIdLabel,
  requiredInputsFor,
  type ModeContract,
} from "./mode-contract-shape";

export * from "./mode-contract-inputs";
export * from "./mode-contract-shape";

/** 契约口清单的**统一形状** —— 工坊封装页与工作流库「画布节点」卡片列都读它。
 *
 *  两份视图看的必须是同一张清单：一份按内置契约（按模式）、一份按用户改过的
 *  模式契约注册表。若各读各的，同一页面上两个页签会列出不同的口（ISSUE #596
 *  的「对外参数显示不一致」就是这么来的）。 */
export type ContractEntryDisplay = {
  /** 自定义口的可选配置（默认值 / 范围 / 枚举 / 提示），预览据此渲染。 */
  config?: ModeContractCustomConfig | undefined;
  control: "text" | "size" | "image" | "duration" | "number";
  id: string;
  label: string;
  /** seed 口的「控件后行为」四态（ISSUE #6514）；非 seed 口 / 契约未配时缺省。 */
  seedMode?: SeedMode;
  /** 该契约声明的尺寸来源（只在 `size` 口上带）：尺寸口是派生口，不接收外部值。 */
  sizeSource?: SizeSource;
};

/** 契约口 id → 工坊控件形态（尺寸是组合控件、时长是秒数选择、其余按图示）。
 *
 *  自定义口按它自己的简单类型给控件：文本 / 图片 / 数字 —— 类型是作者选的，
 *  不从 id 之外的任何地方推。
 *
 *  **这是「契约口 → 控件形态」的唯一口径**（#4494）：封装状态派生
 *  （`workshop-encapsulation-status`）与此同源。预制口逐个登记 —— default
 *  兜成 "image" 曾让 seed / lora-name / lora-strength 在流程测试表单里出
 *  图片选择器；未知 / 历史遗留 id 兜成 "text"（文本框什么值都放得下，图片
 *  选择器只对图片族口成立）。 */
export function contractControlFor(
  id: string,
  customInputs?: ReadonlyArray<ModeContractCustomInput>,
): ContractEntryDisplay["control"] {
  const custom = customInputs?.find((item) => item.id === id);
  if (custom) {
    return custom.kind;
  }
  if (id === "size") {
    return "size";
  }
  if (id === "duration") {
    return "duration";
  }
  if (id === "prompt" || id === "negative" || loraClassOf(id) === "lora-name") {
    return "text";
  }
  if (id === "seed" || loraClassOf(id) === "lora-strength") {
    return "number";
  }
  if (
    id === "reference-image" ||
    id.startsWith("reference-image-") ||
    id === "first-frame" ||
    id === "last-frame"
  ) {
    return "image";
  }
  return "text";
}

/** **某一模式生效的契约口清单**：用户改过的模式用注册表里的口径，未改过的
 *  回落内置默认。仓库里凡是「按模式列对外口」的地方都该经它取，别自己
 *  调 `exposedParamsForMode` / 自己解析 `storedContracts`。 */
export function modeContractEntries(
  mode: string | null | undefined,
  storedContracts?: ReadonlyArray<ModeContract> | null,
): Array<ContractEntryDisplay> {
  const code = upperToken(mode);
  const stored = storedContracts?.find((c) => c.mode === code);
  if (stored) {
    return contractToStatusEntries(stored);
  }
  return exposedParamsForMode(mode).map((def) => ({
    id: def.id,
    label: def.label,
    control: contractControlFor(def.id),
  }));
}

/** 契约 → 封装状态派生用的口子清单（id / 展示名 / 工坊控件形态）。
 *
 *  自定义口的展示名与类型只此一处可取（契约里存着），所以这里必须把
 *  `contract.customInputs` 一起带上 —— 不带的话下游只会拿到一条中性兜底名，
 *  作者起的名字在画布 / 封装页签上全都看不见。 */
export function contractToStatusEntries(contract: ModeContract): Array<ContractEntryDisplay> {
  const customInputs = contract.customInputs;
  return contract.inputs.map((type) => ({
    config: customInputs?.find((def) => def.id === type)?.config,
    id: type,
    // 带序号的参考图口展示为「参考图 2」（与 exposedParamsForMode 的命名一致）
    label: modeContractInputIdLabel(type, customInputs),
    control: contractControlFor(type, customInputs),
    /* seed 口带上契约配的四态（ISSUE #6514），下游（编辑器 / 封装 / 生成）据此呈现
     * 与下发；非 seed 口不带这一格。 */
    ...(type === "seed" && contract.seedMode !== undefined ? { seedMode: contract.seedMode } : {}),
    /* 尺寸来源声明挂在 `size` 口上：下游据此知道这一口是派生口（只读展示来源图的像素）。 */
    ...(type === "size" && isSizeSource(contract.sizeSource)
      ? { sizeSource: contract.sizeSource }
      : {}),
  }));
}

/** 契约 → 远端适配器的默认输入映射（size 拆成宽高比 + 百万像素 + 倍数三行）。
 *
 *  第 2 张起的参考图口（reference-image-2…）没有约定的默认请求体字段名，这里不猜：
 *  不生成默认行，留给用户在适配器页自行加一行并把字段名填成该接口实际用的名字。
 *  **自定义口同理**：名字是作者起的，谁也猜不出该接口管它叫什么 —— 这里跳过，
 *  本地工作流侧照常可用（落点由作者连线声明）。 */

/**
 * 预制契约口 → 适配器输入行的固定映射。
 *
 * 用 `Record<ModeContractInputType, ...>` 让 TS 强制穷尽：
 * `MODE_CONTRACT_INPUT_TYPES` 里新增一个 type、忘了在这里登记，
 * `pnpm exec tsc --noEmit` 立刻报「缺属性」。原实现是无 `default` 的
 * `switch (id)`，加新预制口时**运行时会被静默跳过**（表现为「工作流入参
 * 配置里看不到这个字段」，无声无息），编译器完全不看。改成查表后，
 * 「新加 type → 必须同步登记适配器行」变成硬约束。
 */
const CONTRACT_INPUT_TO_ADAPTER: Record<
  ModeContractInputType,
  Array<{ field: string; type: WorkshopInputType }>
> = {
  prompt: [{ type: "prompt", field: "prompt" }],
  negative: [{ type: "negative", field: "negative_prompt" }],
  size: [
    { type: "aspect-ratio", field: "aspect_ratio" },
    { type: "megapixels", field: "megapixels" },
    { type: "multiple", field: "multiple" },
  ],
  "reference-image": [{ type: "image", field: "image" }],
  "first-frame": [{ type: "first-frame", field: "first_frame" }],
  "last-frame": [{ type: "last-frame", field: "last_frame" }],
  duration: [{ type: "duration", field: "duration" }],
  /* 种子：远端接口的通行字段名就是 seed（WORKSHOP_INPUT_TYPES 里同名声明的
   * 那一族）。是否真的下发由适配器的 inputs 行决定 —— 这里只保证「契约 →
   * 适配器」的桥接层不缺行（本表存在的意义就是不让新预制口在这里静默漏）。 */
  seed: [{ type: "seed", field: "seed" }],
  /* 角色 LoRA（FR-QA-02③ · #2622）：本地通道走「lora-name」契约口；
   * 远端接口暂无标准 lora 字段 —— 桥接行在此保证不缺（本表的意义），
   * 实际下发由适配器的 inputs 行决定（现无适配器声明它 → 远端不生效）。 */
  "lora-name": [{ type: "lora-model", field: "lora" }],
  "lora-strength": [{ type: "lora-weight", field: "lora_strength" }],
};

export function adapterInputsFromContract(
  contract: ModeContract,
): Array<{ field: string; type: WorkshopInputType }> {
  const out: Array<{ field: string; type: WorkshopInputType }> = [];
  const sizeDerived = isSizeSource(contract.sizeSource);
  for (const id of contract.inputs) {
    /* 契约声明了尺寸来源 ⇒ 尺寸是派生口（由那张图的实际像素决定），不接收外部
     *  尺寸值 —— 远端适配器不再为它产出三行默认映射，也不把它报成「未映射」。 */
    if (sizeDerived && id === "size") {
      continue;
    }
    // 带序号的参考图口 (`reference-image-${n}`) 与自定义口 (`custom-${k}-${n}`)
    // 由本地工作流侧连线声明落点，不进这张表；判据用 isModeContractInputType
    // 精确挑出「字面量预制口」这一族。
    if (!isModeContractInputType(id)) {
      continue;
    }
    out.push(...CONTRACT_INPUT_TO_ADAPTER[id]);
  }
  return out;
}

/** 契约口 → **按契约口分组**的输入行（ISSUE #3778：测试页的统一输入改按契约渲染）。
 *
 *  与 `adapterInputsFromContract` 的分工：那份拍平成适配器行（丢掉「来自哪个
 *  契约口」），这份保留归属 —— 调用方要按契约口标「必备 / 可选」、按契约口的
 *  顺序展示、并给复合口（size）整体渲染一个控件而不是三行离散输入。展开表
 *  仍是 `CONTRACT_INPUT_TO_ADAPTER` 这一份（TS 强制穷尽），这里不另抄映射。
 *
 *  带序号参考图（第 2 张起）与自定义口 `types` 为空：远端 API 通道没有对应的
 *  输入类型（第 1 张参考图映射到 `image`，其余通道不承接），由调用方按
 *  「未承接」渲染 —— 显式标出来，不静默丢弃。 */
export type ContractInputEntry = {
  /** 契约口 id（原样带出；必备判断与展示名都按它查）。 */
  id: ModeContractInputId;
  /** 该口是否必备（`requiredInputsFor` 的生效集，含缺省回落内置默认）。 */
  required: boolean;
  /** 适配器层的输入类型行（预制口按展开表；空数组 = 通道无对应类型）。 */
  types: Array<WorkshopInputType>;
};

export function expandContractInputs(contract: {
  inputs: ReadonlyArray<string>;
  required?: ReadonlyArray<string> | undefined;
  sizeSource?: SizeSource | undefined;
}): Array<ContractInputEntry> {
  const requiredSet = new Set<string>(requiredInputsFor(contract));
  const sizeDerived = isSizeSource(contract.sizeSource);
  const out: Array<ContractInputEntry> = [];
  for (const id of contract.inputs) {
    /* 非契约口 id（脏数据）跳过：下游读不出标签与类型，留着只会渲染出
     * 一行没有名字的口。归一化链路本就丢这类 id，这里同口径。 */
    if (!isModeContractInputId(id)) {
      continue;
    }
    out.push({
      id,
      required: requiredSet.has(id),
      /* 契约声明了尺寸来源 ⇒ 尺寸口是派生口，远端通道没有可映射的输入类型
       *  （与自定义口同档：只剩「本地 / 只读展示」这一面）。 */
      types:
        isModeContractInputType(id) && !(sizeDerived && id === "size")
          ? CONTRACT_INPUT_TO_ADAPTER[id].map((row) => row.type)
          : [],
    });
  }
  return out;
}
