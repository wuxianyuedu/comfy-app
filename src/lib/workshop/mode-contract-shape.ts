// ── 模式契约的**形状与注册表**（纯函数层，ISSUE #6455 从 `model-mode-contract.ts` 拆出）──
// `ModeContract` 的类型、内置必备口的推导、入库 JSON 的归一化与「改没改过」的签名。
// 输入口那一族在 `mode-contract-inputs.ts`。
import { isRecord } from "~/lib/is-record";
import { compareText } from "~/lib/ordered-set";
import { upperToken } from "~/lib/upper-token";
import {
  exposedParamDisplayLabel,
  exposedParamsForMode,
} from "~/lib/workflow/workflow-exposed-params";
import { DEFAULT_SEED_MODE, isSeedMode, type SeedMode } from "~/lib/workflow/seed-mode";
import {
  isSizeSource,
  sizeSourceAvailableIn,
  type SizeSource,
} from "~/lib/workflow/workflow-size-source";
import { ALL_WORKFLOW_TYPES, WORKFLOW_CATEGORIES } from "~/lib/workflow/workflow-types";
import type { WorkflowCategory } from "~/lib/workflow/workflow-types";
import defaultsJson from "./mode-contract-defaults.json";
import {
  customInputKindOf,
  isCustomContractInputId,
  isModeContractInputId,
  type ModeContractCustomConfig,
  type ModeContractCustomInput,
  type ModeContractInputId,
} from "./mode-contract-inputs";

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
  return m ? Number(m.groups?.["index"]) : 0;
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
  /** 模式所属类别（左栏按它分组）。缺省 = 从工作流类型表取。 */
  category?: WorkflowCategory;
  /** 自定义口的定义（id → 作者填的展示名 + 简单类型）。
   *
   *  `inputs` 里的自定义口必须在其中有定义：没有定义的口下游读不出名字与类型
   *  （归一化时直接丢弃那个口，见 `parseModeContracts`）。 */
  customInputs?: Array<ModeContractCustomInput>;
  /** 统一输入口（有序；取值为 ModeContractInputId）。 */
  inputs: Array<ModeContractInputId>;
  /** 模式的中文展示名（界面左栏与编辑区标题用它）。
   *
   *  缺省 = 从工作流类型表取，再兜底模式码。显式写入即用户改过名或新建模式，
   *  随本机覆盖 / 项目基线一起生效。 */
  label?: string;
  /** 工作流库定义的模式码（T2I / I2I / D2I … T2V / I2V …），或用户新增的模式码。 */
  mode: string;
  /** 必备口（有序子集；缺省 = 内置默认，见 `requiredInputsFor`）。
   *
   *  用 `undefined` 而不是空数组表达「没配过」：内置默认（提示词）与「用户
   *  主动清空了必备口」是两个不同的状态，用空数组一锅端会让「我明明取消勾选了」
   *  与「我还没配过」读起来一样。 */
  required?: ModeContractRequired | undefined;
  /** 种子口的「控件后行为」四态（fixed / increment / decrement / random，ISSUE #6514）。
   *
   *  一种模式只有一个 seed 口，所以四态挂在契约级而不是逐口存。它是**模式级默认**：
   *  工坊 / 测试模型用该契约生成时下发 `control_after_generate`；工作流 IO 里作者
   *  自己给那一条 seed 口配了 `seedMode` 时以作者为准（下游覆盖本默认）。
   *  `undefined` = 没配过（回落 `DEFAULT_SEED_MODE`，见 `derivedModeContract` / 归一化）。 */
  seedMode?: SeedMode;
  /** 尺寸来源声明（模式级默认）：本模式的生成尺寸由哪一张输入图的实际像素决定，
   *  不接收外部尺寸值（如首帧图生视频取 `first-frame`）。`undefined` = 没声明，
   *  沿用「尺寸口由外部传入」的现状。
   *
   *  为什么挂在契约上：模式契约是「这一模式对外暴露哪些口」的权威口径，而
   *  「尺寸口是派生的」正是这一模式的口语语义 —— 只有工作流级
   *  `paramMap.sizeSource` 表达不了「同模式的每条工作流都不接收尺寸」。
   *  工作流级的个别覆盖仍优先（见 `resolveSizeSource`）。 */
  sizeSource?: SizeSource | undefined;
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
  required?: ReadonlyArray<string> | undefined;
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

/** 模式码的合法形状：字母开头，只含大写字母 / 数字 / 下划线 / 连字符。
 *  与 `upperToken` 同一口径先归一，大小写不敏感。 */
export function isModeCode(raw: unknown): boolean {
  return /^[A-Z][A-Z0-9_-]*$/.test(upperToken(raw));
}

/** 界面新增模式时的初始契约：按所选类别给一套可直接改的基础输入口。 */
export function newModeContract(args: {
  category: WorkflowCategory;
  label: string;
  mode: string;
}): ModeContract {
  const inputs: Array<ModeContractInputId> =
    args.category === "video"
      ? ["prompt", "negative", "size", "duration", "seed"]
      : args.category === "audio"
        ? ["prompt", "negative", "seed"]
        : ["prompt", "negative", "size", "seed"];
  return {
    category: args.category,
    inputs,
    label: args.label.trim(),
    mode: upperToken(args.mode),
    required: builtInRequiredInputs(inputs),
    seedMode: DEFAULT_SEED_MODE,
  };
}

/** 成品配置覆盖的模式码（生成类模式全集）。
 *
 *  从 `ALL_WORKFLOW_TYPES` 里 `isGenerative` 的那一批**派生**，不再手写一份：
 *  手写清单的失效形态是安静的 —— 工作流类型表新加一个生成类模式，这里没跟上，
 *  那个模式在契约编辑器里就查不到，而界面上没有任何地方会说这件事。派生之后，
 *  「新增一个模式」只需在类型表加一条，这里自动跟随。
 *  行为侧由 `model-mode-contract.test.ts` 的双向比对守住（派生后天然相等）。 */
export const ALL_CONTRACT_MODES: ReadonlyArray<string> = ALL_WORKFLOW_TYPES.filter(
  (type) => type.isGenerative,
).map((type) => type.code);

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
    label: contract.label ?? null,
    category: contract.category ?? null,
    inputs: contract.inputs,
    required: requiredInputsFor(contract),
    /* seed 口的四态是契约的一格（ISSUE #6514）：改它 = 改过，要进「已改」判据。 */
    seedMode: contract.seedMode ?? null,
    /* 尺寸来源同样是契约的一格：改它 = 改过（保存 / 导入导出 / 差集都按签名判）。 */
    sizeSource: contract.sizeSource ?? null,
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
    const contract = parseContractEntry(item);
    if (contract === null || seen.has(contract.mode)) {
      continue;
    }
    seen.add(contract.mode);
    out.push(contract);
  }
  return out;
}

/** 归一化契约的可选标量格（展示名 / 类别 / 必备口 / seed 四态 / 尺寸来源）。
 *  与 `parseContractEntry` 分开：后者只做「模式码 + 口清单」这两道必须通过的判据，
 *  可选格的逐项校验收在这里（圈复杂度账见规范 §19.2）。 */
function parseContractOptionals(
  rec: Record<string, unknown>,
  inputs: ReadonlyArray<ModeContractInputId>,
): Pick<ModeContract, "label" | "category" | "required" | "seedMode" | "sizeSource"> {
  const label = typeof rec["label"] === "string" ? rec["label"].trim() : "";
  const inputIds = new Set<string>(inputs);
  /* 必备口：只收契约里真的存在的口（`required` 缺失 = 没配过 → 存 undefined，
   *  由 `requiredInputsFor` 回落内置默认）。 */
  const required = Array.isArray(rec["required"])
    ? rec["required"].filter(
        (i): i is ModeContractInputId => isModeContractInputId(i) && inputIds.has(i),
      )
    : undefined;
  /* seed 口的四态：只在契约真的有 seed 口时保留，且值必须合法 */
  const seedMode =
    inputIds.has("seed") && isSeedMode(rec["seedMode"]) ? rec["seedMode"] : undefined;
  /* 尺寸来源：来源口必须在本契约的 inputs 里且是图片口（首帧 / 尾帧 / 参考图系），
   *  否则丢弃该字段 —— 悬空来源等于「指着不存在的口」，下游读不出图片却按派生处理。 */
  const sizeSource =
    isSizeSource(rec["sizeSource"]) && sizeSourceAvailableIn(inputs, rec["sizeSource"])
      ? rec["sizeSource"]
      : undefined;
  return {
    ...(label ? { label } : {}),
    ...(isWorkflowCategory(rec["category"]) ? { category: rec["category"] } : {}),
    ...(required === undefined ? {} : { required }),
    ...(seedMode === undefined ? {} : { seedMode }),
    ...(sizeSource === undefined ? {} : { sizeSource }),
  };
}

/** 归一化单条契约：非法模式码 / 空口清单返回 null（由调用方跳过）。 */
function parseContractEntry(rec: Record<string, unknown>): ModeContract | null {
  const mode = upperToken(rec["mode"]);
  if (!isModeCode(mode)) {
    return null;
  }
  /* 自定义口定义先解析：`inputs` 里的自定义口要靠它才能留下 —— 没有定义的口
   *  下游读不出名字与类型，列出来只会是一张无名卡片。 */
  const customInputs = parseCustomInputs(rec["customInputs"]);
  const rawInputs = Array.isArray(rec["inputs"]) ? rec["inputs"] : [];
  const inputs = rawInputs.filter(
    (i): i is ModeContractInputId =>
      isModeContractInputId(i) &&
      (customInputKindOf(i) === null || customInputs.some((def) => def.id === i)),
  );
  if (inputs.length === 0) {
    return null;
  }
  /* 只留本契约真的用到的自定义口定义：`inputs` 里已删掉的口，定义跟着消失
   *  （否则注册表会随每次「加一个又删一个」永久膨胀）。 */
  const inputIds = new Set<string>(inputs);
  const usedCustomInputs = customInputs.filter((def) => inputIds.has(def.id));
  return {
    mode,
    inputs,
    ...parseContractOptionals(rec, inputs),
    ...(usedCustomInputs.length > 0 ? { customInputs: usedCustomInputs } : {}),
  };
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
  if (Array.isArray(raw["options"])) {
    const options = raw["options"].filter(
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

/** 类别值域守卫（与 `WORKFLOW_CATEGORIES` 同源，不手抄词表）。 */
function isWorkflowCategory(value: unknown): value is WorkflowCategory {
  return WORKFLOW_CATEGORIES.some((category) => category === value);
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
    const id = typeof rec["id"] === "string" ? rec["id"] : "";
    const label = typeof rec["label"] === "string" ? rec["label"].trim() : "";
    const kind = customInputKindOf(id);
    if (!kind || !label || !isCustomContractInputId(id)) {
      continue;
    }
    if (out.some((def) => def.id === id)) {
      continue;
    }
    out.push({ config: parseCustomConfig(rec["config"]), id, label, kind });
  }
  return out;
}
