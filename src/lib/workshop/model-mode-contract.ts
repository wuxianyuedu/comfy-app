// ── 模式契约注册表：每种模式的统一输入（纯函数层）──────────────────────
// 工坊对外只说「统一输入」，契约是**模式的**统一口径（工坊对用户：每种模式
// 对外暴露哪些口、哪些口必备）；远端模型按接口请求体细分的那一侧（适配器）
// 在同子域的 `remote-model-adapter.ts`，两边的桥接在本文件的
// `adapterInputsFromContract`（契约口 → 适配器默认行）。可配置的契约注册表
// 只存**用户改过的模式**；未改过的模式回落内置默认（exposedParamsForMode），
// 保证升级零破坏。
//
// **输出类别不再是契约的一部分**（ISSUE #4072）：模式本身已按类别区分
// （工作流类型表里的 `category`，契约编辑器的左栏就按它分组），再让用户
// 为每个模式挑一次「输出类别」是重复选择且会与模式本身矛盾。产物的类别
// 由**模式码**唯一决定（`workflow-types` 的 `category`），不进契约。

import { clampInt } from "~/lib/clamp";
import { isRecord } from "~/lib/is-record";
import { compareText } from "~/lib/ordered-set";
import { upperToken } from "~/lib/upper-token";
import {
  EXPOSED_PARAM_DISPLAY_LABEL,
  exposedCustomKindOf,
  exposedParamDisplayLabel,
  exposedParamsForMode,
  type ExposedCustomKind,
} from "~/lib/workflow/workflow-exposed-params";
import { DEFAULT_SEED_MODE, isSeedMode, type SeedMode } from "~/lib/workflow/seed-mode";
import type { WorkshopInputType } from "~/lib/workshop/remote-model-adapter";

/* 项目默认（#3603 起即**完整基线**）：入库、跟代码走的那份。静态 import（不走
 * fs）——编译进产物后读到的就是这份快照，与开发检出里现读磁盘的那份
 * （`mode-contract.server.ts` 按 `MODE_CONTRACT_DEFAULTS_REL_PATH` 读）指向同一
 * 份文件。运行期只读不写（ISSUE #5001）：改它走改代码 / 提 PR 那条路。
 *
 * #3603 起这份 JSON 是**全部生成类模式的完整注册表**（不再是「与推导的差集」）：
 * 每个模式的口清单 / 输出 / 必备口都显式写在文件里（`required` 一并固化）。
 * 为什么不再留「差集 + 代码推导」两层：改多了之后几乎所有模式都会被显式配置过
 * （业主原话），到那时「JSON 里有的以 JSON 为准、没有的跟推导」就是两套出处各管
 * 一半 —— 现在单一出处是这份 JSON；推导（`derivedModeContract`）退居两处：本 PR
 * 迁移的**生成源**（一次性逐字导出），以及手改 JSON 误删某模式时的**兜底**（那个
 * 模式照常出现在界面上，而不是静默消失 —— 完整性由 `model-mode-contract.test.ts`
 * 的基线判据守着）。 */
import defaultsJson from "./mode-contract-defaults.json";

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
  config?: ModeContractCustomConfig;
  /** 契约口 id（`custom-<类型>-<序号>`；序号在契约内不与其它自定义口重复）。 */
  id: ModeContractInputId;
  /** 简单类型（恒与 id 里编的类型一致 —— 归一化时以 id 为准）。 */
  kind: ModeContractCustomKind;
  /** 展示名（作者填）。空名不留（归一化时丢弃）。 */
  label: string;
};

/** 契约口 id 的完整值域：8 个基础口 +「参考图」第 2 张起带序号
 *  （`reference-image-2`）+ 自定义口（`custom-<类型>-<序号>`）。
 *
 *  与适配器侧的 WorkshopInputType 是**两套 id**，别混用：适配器口按接口请求体
 *  分得更细（契约的「尺寸」在适配器层拆成 aspect-ratio + megapixels + multiple），
 *  契约口是工坊对用户的统一口径（尺寸 / 参考图 / 自定义）。 */
export type ModeContractInputId =
  | ModeContractInputType
  | `reference-image-${number}`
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
      max = Math.max(max, Number(matched.groups?.index));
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

/** 批量设置必备；只影响目标口，保留其余必备口与顺序。 */
export function setContractInputsRequired(
  contract: ModeContract,
  ids: ReadonlyArray<ModeContractInputId>,
  required: boolean,
): ModeContract {
  const selected = new Set(ids);
  const current = requiredInputsFor(contract);
  const next = required
    ? contract.inputs.filter((id) => current.includes(id) || selected.has(id))
    : current.filter((id) => !selected.has(id));
  return { ...contract, required: next };
}

/** 展示名在同一契约内大小写不敏感唯一；`excludeId` 用于重命名当前口。 */
export function isContractInputLabelTaken(
  label: string,
  inputs: ReadonlyArray<string>,
  customInputs: ReadonlyArray<ModeContractCustomInput> = [],
  excludeId?: ModeContractInputId,
): boolean {
  const key = label.trim().toLowerCase();
  if (key === "") {
    return false;
  }
  return inputs.some((id) => {
    if (id === excludeId || !isModeContractInputId(id)) {
      return false;
    }
    return modeContractInputIdLabel(id, customInputs).trim().toLowerCase() === key;
  });
}

/** 已存在的重名项（只读诊断，不静默去重）。 */
export function duplicateContractInputLabels(contract: ModeContract): Array<string> {
  const counts = new Map<string, number>();
  for (const id of contract.inputs) {
    const key = modeContractInputIdLabel(id, contract.customInputs ?? [])
      .trim()
      .toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, count]) => count > 1).map(([label]) => label);
}

/** 带序号的参考图口的序号（`reference-image-2` → 2；非带序号口返回 0）。 */
export function referenceImageSlotIndex(id: string): number {
  const m = /^reference-image-(?<index>\d+)$/.exec(id);
  return m ? Number(m.groups?.index) : 0;
}

/** 任意契约口 id 的展示名（带序号的参考图口显示为「参考图 2」，其余同基础口）。
 *
 *  转发 `exposedParamDisplayLabel`：契约口清单的措辞只有那一份（ISSUE #596），
 *  本模块不再自己拼字符串。**自定义口例外**：它的名字只有契约知道（作者起的），
 *  所以调用方要把该契约的自定义口定义一起传进来 —— 不传时退回一条中性兜底名，
 *  不会显示成「提示词」这类张冠李戴的措辞。 */
export function modeContractInputIdLabel(
  id: ModeContractInputId,
  customInputs?: ReadonlyArray<ModeContractCustomInput>,
): string {
  const custom = customInputs?.find((item) => item.id === id);
  return custom ? custom.label : exposedParamDisplayLabel(id);
}

/* 下一个可追加的参考图口 id —— 参考图不设数量上限，每次追加下一个序号槽
 *（`reference-image` 之后是 `reference-image-2`、`-3`，依次递增）。 */
export function nextReferenceImageId(
  inputs: ReadonlyArray<ModeContractInputId>,
): ModeContractInputId {
  let max = 0;
  for (const id of inputs) {
    const slot = id === "reference-image" ? 1 : referenceImageSlotIndex(id);
    if (slot > max) {
      max = slot;
    }
  }
  return max === 0 ? "reference-image" : `reference-image-${max + 1}`;
}

/** 一个契约口在**这一模式下**是否必备。
 *
 *  必备 = 工坊/运行环节少不得它：缺了它这条工作流在工坊里驱动不起来（也是
 *  「这条流能不能跑」的判据 —— 与工作流的可执行性是两个问题，别混）。
 *
 *  **为什么做成配置而不是写死**：以前判据是代码里一句「id === "prompt"」，
 *  于是「负向提示词要不要必备」「时长对视频是不是必备」这类问题的答案只能靠改
 *  代码。用户口径是「哪个是必备的应该能配」（ISSUE #632）—— 现在它随契约走，
 *  在「模式契约」编辑器里按模式勾选。
 *
 *  没勾任何口 = 这条模式没有必备口（工坊不因缺某个口而判它不可用）。 */
export type ModeContractRequired = Array<ModeContractInputId>;

/** 一种模式的统一输入契约（工坊对外口径）。
 *
 *  **没有「输出类别」这一格**（ISSUE #4072）：模式本身已按类别区分
 *  （`workflow-types` 的 `category`，契约编辑器的左栏就按它分组），再让
 *  用户为每个模式挑一次是重复选择，且会与模式本身矛盾（把文生图挑成
 *  「视频」）。产物的类别由模式码唯一决定，不进可配置契约。 */
export type ModeContract = {
  /** 自定义口的定义（id → 作者填的展示名 + 简单类型）。
   *
   *  `inputs` 里的自定义口必须在其中有定义：没有定义的口下游读不出名字与类型
   *  （归一化时直接丢弃那个口，见 `parseModeContracts`）。 */
  customInputs?: Array<ModeContractCustomInput>;
  /** 统一输入口（有序；取值为 ModeContractInputId）。 */
  inputs: Array<ModeContractInputId>;
  /** 工作流库定义的模式码（T2I / I2I / D2I … T2V / I2V …）。 */
  mode: string;
  /** 必备口（有序子集；缺省 = 内置默认，见 `requiredInputsFor`）。
   *
   *  用 `undefined` 而不是空数组表达「没配过」：内置默认（提示词）与「用户
   *  主动清空了必备口」是两个不同的状态，用空数组一锅端会让「我明明取消勾选了」
   *  与「我还没配过」读起来一样。 */
  required?: ModeContractRequired;
  /** 种子口的「控件后行为」四态（fixed / increment / decrement / random，ISSUE #6514）。
   *
   *  一种模式只有一个 seed 口，所以四态挂在契约级而不是逐口存。它是**模式级默认**：
   *  工坊 / 测试模型用该契约生成时下发 `control_after_generate`；工作流 IO 里作者
   *  自己给那一条 seed 口配了 `seedMode` 时以作者为准（下游覆盖本默认）。
   *  `undefined` = 没配过（回落 `DEFAULT_SEED_MODE`，见 `derivedModeContract` / 归一化）。 */
  seedMode?: SeedMode;
};

/** 内置的必备口判定（一份契约没显式列必备口时用它）。
 *
 *  提示词是所有生成模式的必备口：工坊的每条链路都是「一段提示词 → 一次生成」，
 *  没有承载提示词的端口，这条工作流在工坊里根本驱动不起来。其余口不预设必备
 *  —— 它们是可选的补充（负向 / 首尾帧 / 参考图 / 尺寸由工作流默认值兜底）。 */
export function builtInRequiredInputs(
  inputs: ReadonlyArray<ModeContractInputId>,
): ModeContractRequired {
  return inputs.filter((id) => id === "prompt");
}

/** 某契约生效的必备口：显式配过用配过的，没配过用内置默认。
 *
 *  入参收 `string[]`（不是 `ModeContractInputId[]`）：调用方拿到的口子清单常常
 *  来自展示派生（`ContractEntryDisplay[]` 的 `id: string`），为了一次判空去反向
 *  断言类型没有意义 —— 非契约 id 本来就落不进必备判据（会被 `inputs` 过滤掉）。 */
export function requiredInputsFor(contract: {
  inputs: ReadonlyArray<string>;
  required?: ReadonlyArray<string>;
}): ModeContractRequired {
  const source =
    contract.required ??
    builtInRequiredInputs(
      contract.inputs.filter((id): id is ModeContractInputId => isModeContractInputId(id)),
    );
  /* 必备口必须是本契约里存在的口：契约里删掉某口之后，残留的 required 条目会
   *  让「缺了必备口」永远为真（页面提示一个已经不存在的口缺落点）。 */
  return source.filter(
    (id): id is ModeContractInputId => isModeContractInputId(id) && contract.inputs.includes(id),
  );
}

/** 某个模式**由推导得到**的那份契约（按模式的口子清单现算）。
 *
 *  这是成品配置（`configuredModeContracts`）与编辑器初值的共同来源：口清单只从
 *  `exposedParamsForMode` 派生一次，别处不再抄一份。 */
export function derivedModeContract(mode: string): ModeContract {
  const inputs = exposedParamsForMode(mode).flatMap((d) =>
    isModeContractInputId(d.id) ? [d.id] : [],
  );
  return {
    mode: upperToken(mode),
    inputs,
    required: builtInRequiredInputs(inputs),
    /* 有 seed 口才带四态默认（与归一化「无 seed 口不挂 seedMode」同口径）：
     * exposedParamsForMode 对每个生成模式都产 seed 口，这里正常都会带上。 */
    ...(inputs.includes("seed") ? { seedMode: DEFAULT_SEED_MODE } : {}),
  };
}

/** 成品配置覆盖的模式码（生成类模式全集）。
 *
 *  取值与 `~/lib/workflow/workflow-types` 的 `ALL_WORKFLOW_TYPES` 里
 *  `isGenerative` 的那一批一致 —— 这份清单由 `configured-mode-contracts.test.ts`
 *  与工作流类型表**双向比对**守住：漏一个模式 = 它在界面上静默消失，而界面上
 *  没有任何地方会说这件事（导航树只在「没有任何地方列它」时才看得出来）。
 *
 *  这里写死而不是直接 import 类型表：`model-mode-contract` 是纯函数层，被契约
 *  编辑器、封装视图、适配器多处读，引整张工作流类型表会把「口清单」这件事
 *  与「工作流有哪些类型」耦合在一起（模式**类别**由类型表按模式查得到，
 *  那是**按模式查**、不是**摊平全集**）。 */
export const ALL_CONTRACT_MODES: ReadonlyArray<string> = [
  "T2I",
  "I2I",
  "R2I",
  "E2I",
  "D2I",
  "P2I",
  "S2I",
  "M2I",
  "T2V",
  "I2V",
  "TI2V",
  "FLF2V",
  "FMF2V",
  "R2V",
  "T2VA",
  "FLF2VA",
  "R2VA",
  "S2V",
  "IA2V",
  "A2V",
  "T2A",
  "T2M",
  "T2S",
];

/** ── 成品配置：编译进源码的那份契约注册表 ────────────────────────────────
 *
 * #3603 起**第一出处是入库的 `mode-contract-defaults.json`**（完整基线：全部
 * 生成类模式的口清单 / 输出 / 必备口都显式在文件里，编辑器全量写回）。历史上
 * 它经历了三站：入库 config 文件（ISSUE #1901）→ 源码推导 + JSON 只存差集
 * （ISSUE #3396）→ 现在的完整 JSON 基线 —— 迁移的方向由业主的使用方式决定：
 * 改多了之后几乎每个模式都会被显式配置，那时「差集 + 推导」就是两套出处各管
 * 一半；单一出处回到文件，「跟代码走」与「改它要走改代码 / 提 PR」的纪律不变。
 *
 * `derivedModeContract` 仍保留两职：迁移时的**生成源**（2026-11 逐字导出成
 * 这份 JSON），以及 JSON 手改坏了（某模式被误删）时的**兜底** —— 那个模式
 * 照常出现在界面上，完整性由基线判据守着，正常到不了兜底。
 *
 * 仍然保留的编辑入口（ISSUE #632 的「哪个口必备应该能配」）写的是**本机覆盖**
 * （`mode-contract.server.ts`），不改这一份 —— 成品配置跟着构建走，覆盖跟着这台
 * 机器走，两者都在而不互相污染。
 *
 * 哪些模式进来：`ALL_MODES` 由调用方给（纯函数层不引工作流类型表，避免把
 * `workflow-types` 这张大表拖进每个读者）；调用点见
 * `mode-contract-config.ts` 的 `CONTRACT_MODES`（= 生成类模式）。
 * `explicit` 参数为测试留注入点（默认读入库 JSON）。 */
export function configuredModeContracts(
  modes: ReadonlyArray<string> = ALL_CONTRACT_MODES,
  explicit: ReadonlyArray<ModeContract> = parseModeContracts(defaultsJson),
): Array<ModeContract> {
  const overrides = new Map(explicit.map((contract) => [contract.mode, contract]));
  return modes.map((mode) => {
    const code = upperToken(mode);
    /* JSON 基线里的条目原样直读；缺失（手改误删）才回落推导兜底。 */
    return overrides.get(code) ?? derivedModeContract(code);
  });
}

/** 契约的稳定比较键：显式字段序序列化。`required` 走 `requiredInputsFor` 固化
 *  （编辑器里 undefined 与「固化后的内置默认」是同一件事）。判「这个模式改没改」
 *  也用它（`mode-contract-config` 的徽标判据，ISSUE #3396 反馈 1）。
 *
 *  字段序**写死**（不靠对象键序）：同一个契约的两份来源（落盘那份 / 编辑器草稿
 *  那份）的键序可能不同（`required` 有没有、`customInputs` 写在哪），按键序
 *  序列化会把「内容一样」读成「不一样」—— 那会让差集把没改过的模式也留下来，
 *  也会让「已改」徽标点亮一堆没动过的模式。 */
export function modeContractSignature(contract: ModeContract): string {
  return JSON.stringify({
    mode: contract.mode,
    inputs: contract.inputs,
    required: requiredInputsFor(contract),
    /* seed 口的四态是契约的一格（ISSUE #6514）：改它 = 改过，要进「已改」判据。 */
    seedMode: contract.seedMode ?? null,
    /* 自定义口定义是**查表**（真正的顺序由 `inputs` 决定），按 id 排一遍再比：
     * 两份来源的书写顺序不同不算「改过」。排序走 `ordered-set` 的 `compareText`
     *（区域设置排序只有那一处实现，规范 16 §16.2.4.55）。 */
    customInputs: [...(contract.customInputs ?? [])]
      .sort((a, b) => compareText(a.id, b.id))
      .map((def) => ({ config: def.config ?? null, id: def.id, kind: def.kind, label: def.label })),
  });
}
/** 校验并归一化一份注册表（去重、剔非法口、模式大写）。
 *
 *  口的合法性用 isModeContractInputId —— 与 modeContractsSave 的入参校验同源。
 *  历史教训：这里用 isModeContractInputType（基础 6 口）时，内置默认契约里带序号的
 *  参考图口会被**静默丢掉**，用户存完再读回来就少一口。
 *
 *  **旧数据里的 `output`（输出类别）被丢弃**（ISSUE #4072）：输出类别不再是
 *  契约的一部分 —— 类别由模式码唯一决定。存量文件里那一格照读不误，但归一化
 *  后不再进契约（读出来就没有这一格，与新写入的形状一致）。 */
export function parseModeContracts(raw: unknown): Array<ModeContract> {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Array<ModeContract> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const rec = item;
    const mode = upperToken(rec.mode);
    if (!mode || seen.has(mode)) {
      continue;
    }
    /* 自定义口定义先解析：`inputs` 里的自定义口要靠它才能留下 —— 没有定义的口
     *  下游读不出名字与类型，列出来只会是一张无名卡片。 */
    const customInputs = parseCustomInputs(rec.customInputs);
    const rawInputs = Array.isArray(rec.inputs) ? rec.inputs : [];
    const inputs = rawInputs.filter(
      (i): i is ModeContractInputId =>
        isModeContractInputId(i) &&
        (customInputKindOf(i) === null || customInputs.some((def) => def.id === i)),
    );
    if (inputs.length === 0) {
      continue;
    }
    /* 必备口：只收契约里真的存在的口（`required` 缺失 = 没配过 → 存 undefined，
     *  由 `requiredInputsFor` 回落内置默认）。 */
    const inputIds = new Set<string>(inputs);
    const required = Array.isArray(rec.required)
      ? rec.required.filter(
          (i): i is ModeContractInputId => isModeContractInputId(i) && inputIds.has(i),
        )
      : undefined;
    /* 只留本契约真的用到的自定义口定义：`inputs` 里已删掉的口，定义跟着消失
     *  （否则注册表会随每次「加一个又删一个」永久膨胀）。 */
    const usedCustomInputs = customInputs.filter((def) => inputIds.has(def.id));
    /* seed 口的四态（ISSUE #6514）：只在契约真的有 seed 口时保留，且值必须合法
     *  —— 非法值丢弃（退回未配，下游按 DEFAULT_SEED_MODE 走），与「口没定义就丢」
     *  同一套「宁可退回最小形态、不传矛盾配置」的归一化口径。 */
    const seedMode = inputIds.has("seed") && isSeedMode(rec.seedMode) ? rec.seedMode : undefined;
    seen.add(mode);
    out.push({
      mode,
      inputs,
      ...(required === undefined ? {} : { required }),
      ...(seedMode === undefined ? {} : { seedMode }),
      ...(usedCustomInputs.length > 0 ? { customInputs: usedCustomInputs } : {}),
    });
  }
  return out;
}

/** 解析自定义口的可选配置（ISSUE #5752）：逐个字段校验，非法字段丢弃；
 *  范围颠倒时整份配置不认（宁可退回最小可用形态，也不把矛盾约束传给下游）。 */
function parseCustomConfig(raw: unknown): ModeContractCustomConfig | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const out: ModeContractCustomConfig = {};
  for (const key of ["defaultValue", "help", "placeholder"] as const) {
    const value = raw[key];
    if (typeof value === "string" && value.trim() !== "") {
      out[key] = value;
    }
  }
  for (const key of ["max", "maxLength", "min", "step"] as const) {
    const value = raw[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  if (Array.isArray(raw.options)) {
    const options = raw.options.filter(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
    if (options.length > 0) {
      out.options = [...new Set(options)];
    }
  }
  if (out.min !== undefined && out.max !== undefined && out.min > out.max) {
    return undefined;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 解析一份契约里的自定义口定义（非法项丢弃）。
 *
 *  类型以 **id 里编的那个**为准：`kind` 字段只是落库后便于人读的冗余，被篡改时
 *  不能让它与 id 走散 —— 走散就等于控件形态与端口族各认一个类型。 */
function parseCustomInputs(raw: unknown): Array<ModeContractCustomInput> {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Array<ModeContractCustomInput> = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const rec = item;
    const id = typeof rec.id === "string" ? rec.id : "";
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    const kind = customInputKindOf(id);
    if (!kind || !label || !isCustomContractInputId(id)) {
      continue;
    }
    if (out.some((def) => def.id === id)) {
      continue;
    }
    out.push({ config: parseCustomConfig(rec.config), id, label, kind });
  }
  return out;
}

/** 契约口清单的**统一形状** —— 工坊封装页与工作流库「画布节点」卡片列都读它。
 *
 *  两份视图看的必须是同一张清单：一份按内置契约（按模式）、一份按用户改过的
 *  模式契约注册表。若各读各的，同一页面上两个页签会列出不同的口（ISSUE #596
 *  的「对外参数显示不一致」就是这么来的）。 */
export type ContractEntryDisplay = {
  /** 自定义口的可选配置（默认值 / 范围 / 枚举 / 提示），预览据此渲染。 */
  config?: ModeContractCustomConfig;
  control: "text" | "size" | "image" | "duration" | "number";
  id: string;
  label: string;
  /** seed 口的「控件后行为」四态（ISSUE #6514）；非 seed 口 / 契约未配时缺省。 */
  seedMode?: SeedMode;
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
  if (id === "prompt" || id === "negative" || id === "lora-name") {
    return "text";
  }
  if (id === "seed" || id === "lora-strength") {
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
  for (const id of contract.inputs) {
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
  required?: ReadonlyArray<string>;
}): Array<ContractInputEntry> {
  const requiredSet = new Set<string>(requiredInputsFor(contract));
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
      types: isModeContractInputType(id)
        ? CONTRACT_INPUT_TO_ADAPTER[id].map((row) => row.type)
        : [],
    });
  }
  return out;
}
