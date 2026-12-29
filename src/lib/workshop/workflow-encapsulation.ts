/* ── 工作流库 → 工坊的「对外参数封装」 ──
 *
 * 工坊（镜头生图 / 视频生成）不该把工作流库里的全部参数摊给用户：一个
 * ComfyUI 工作流可能暴露几十个 widget（steps / cfg / sampler / 各种自定义
 * 节点参数），让编剧型用户逐个填是不合理的。ISSUE #145 的口径是：工坊对外
 * 只暴露「提示词 / 尺寸 / 参考图」三样，其余参数一律用工作流图内自带的值
 * （工坊不下发）。
 *
 * 本模块只做一件事：把工坊的对外值翻译成**契约口 id → 值**，交给映射层落到
 * **作者连过线的端口**上（`applyParamMapping`，只认作者画的线）。
 *
 * **落点只认作者连的线**（用户口径：「工坊封装都靠手动连线，不靠名字约定」）：
 * 某个口（提示词 / 首帧 / 尾帧 / 参考图…）落到工作流的哪一行，由工作流库里作者
 * 拖出来的线声明 —— 与「画布节点」页签的就地运行、与封装状态派生
 * （`workshop-encapsulation-status`）走的是同一份映射
 * （`workflow-param-mapping` 的 `buildParamEntries` + `resolveMapping`）。
 *
 * 这里此前另有一套**按名字 / 节点类名猜槽位**的分类（`classifyWorkshopPin` /
 * `classifyVideoPin`）：图片口是首帧还是尾帧看 `LoadImageFirstFrame` 这类类名、
 * 看 pin 名里有没有「首帧」；尺寸落在宽还是高看名字里有没有 `width`。猜错的时候
 * 用户无从察觉 —— 库里的线说连的是这个口，工坊却按名字把值落到别处。整套名字
 * 启发式已删除：**没有线就是未配置**，如实进 `unmatched`。
 *
 * 无 React、无 IO（规范 §17.2 第②层），因此可直接单测。
 */
import { DEFAULT_SIZE_PRESET_TABLE, type SizePresetTable } from "~/lib/media/size-presets";
import {
  applyParamMapping,
  buildParamEntries,
  parseParamMapping,
  resolveMapping,
  type BlockedComboInput,
} from "~/lib/workflow/workflow-param-mapping";
import { isVideoMode, loraClassOf, loraSlotIndex } from "~/lib/workflow/workflow-exposed-params";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { resolveSizeSource, type SizeSource } from "~/lib/workflow/workflow-size-source";
import { referenceLoaderMax } from "./reference-loader-binding";

/* #6444 拆件：本文件留「对外值 → 契约口 id → 值」（`toContractValues`）、
 * 装配入口（`buildEncapsulatedInputs`）与 unmatched 的用户口径；形状契约、
 * 时长口、对外值读写三族分别住在 `-types` / `-duration` / `-values`。
 * 下面按原路径原样再导出，`~/lib/workshop/workflow-encapsulation` 的导入面零改动。 */
export {
  referenceSlotOf,
  exposedValueOf,
  withExposedValue,
  pruneEmptyExposedValues,
} from "./workflow-encapsulation-values";
import { toContractValues } from "./workflow-encapsulation-contract-values";

import type {
  EncapsulatedInputs,
  EncapsulationWarning,
  SizeSpecValue,
  WorkshopExposedValues,
} from "./workflow-encapsulation-types";

export type { EncapsulatedInputs, EncapsulationWarning, SizeSpecValue, WorkshopExposedValues };

function hasEntry(entries: ReadonlyArray<{ id: string }>, id: string): boolean {
  return entries.some((entry) => entry.id === id);
}

function effectiveValuesFor(args: {
  /** 模式契约声明的尺寸来源（模式级默认；工作流级 `paramMap.sizeSource` 优先）。 */
  contractSizeSource?: SizeSource | null | undefined;
  mode: string | null | undefined;
  paramMap: unknown;
  values: WorkshopExposedValues;
}): { effectiveValues: WorkshopExposedValues; sizeSource: SizeSource | null } {
  const referenceCap = referenceLoaderMax(args.paramMap);
  const sizeSource = resolveSizeSource({
    contractSizeSource: args.contractSizeSource,
    mode: args.mode,
    paramMap: args.paramMap,
  });
  /* 尺寸来源已声明 ⇒ 尺寸是派生口：清掉外部尺寸值，不把它下发给工作流。 */
  const refs = args.values.referenceImages ?? [];
  const cappedRefs =
    referenceCap !== null && refs.length > referenceCap ? refs.slice(0, referenceCap) : undefined;
  const effectiveValues: WorkshopExposedValues = {
    ...(cappedRefs === undefined ? args.values : { ...args.values, referenceImages: cappedRefs }),
    ...(sizeSource === null ? {} : { size: undefined }),
  };
  return { effectiveValues, sizeSource };
}

function isReferenceUnlanded(args: {
  hasExplicitFirstFrame: boolean;
  hasFirstFramePort: boolean;
  referenceCapacity: number;
  refs: ReadonlyArray<string>;
  refSlotCount: number;
}): boolean {
  if (args.refs.length === 0) {
    return false;
  }
  if (args.refSlotCount === 0) {
    if (!args.hasFirstFramePort) {
      return true;
    }
    /* 只有「首张参考图当首帧回落」这一条落点：已显式给首帧时一张也接不住。 */
    const consumed = args.hasExplicitFirstFrame ? 0 : 1;
    return args.refs.length > consumed;
  }
  return args.refs.length > args.referenceCapacity;
}

function addVideoUnmatched(args: {
  effectiveMode: string | null;
  effectiveValues: WorkshopExposedValues;
  entries: ReadonlyArray<{ id: string }>;
  refs: ReadonlyArray<string>;
  refUnlanded: boolean;
  reported: Set<string>;
}): void {
  const { effectiveValues: values, entries, refs, refUnlanded, reported } = args;
  if (!isVideoMode(args.effectiveMode)) {
    return;
  }
  if (
    (values.firstFrame !== undefined || (refs.length > 0 && !refUnlanded)) &&
    !hasEntry(entries, "first-frame")
  ) {
    reported.add("first-frame");
  }
  if (values.lastFrame !== undefined && !hasEntry(entries, "last-frame")) {
    reported.add("last-frame");
  }
  if (
    (values.duration !== undefined || values.frames !== undefined) &&
    !hasEntry(entries, "duration")
  ) {
    reported.add("duration");
  }
}

function addSizeUnmatched(args: {
  entries: ReadonlyArray<{ id: string }>;
  reported: Set<string>;
  resolved: Record<string, string | null>;
  sizeSource: SizeSource | null;
  sizeValue: WorkshopExposedValues["size"];
}): void {
  if (args.sizeSource !== null || args.sizeValue === undefined) {
    return;
  }
  const sizeIds = args.entries
    .filter((entry) => entry.id.startsWith("size-"))
    .map((entry) => entry.id);
  if (sizeIds.length === 0) {
    return;
  }
  const landed = sizeIds.some((id) => args.resolved[id] !== undefined && !args.reported.has(id));
  for (const id of sizeIds) {
    args.reported.delete(id);
  }
  if (!landed) {
    args.reported.add("size");
  }
}

function addCustomUnmatched(args: {
  entries: ReadonlyArray<{ id: string }>;
  reported: Set<string>;
  values: WorkshopExposedValues;
}): void {
  for (const id of Object.keys(args.values.custom ?? {})) {
    if (!hasEntry(args.entries, id)) {
      args.reported.add(id);
    }
  }
}

function assertReferenceCapacity(args: {
  effectiveValues: WorkshopExposedValues;
  entries: ReadonlyArray<{ cls: string; id: string }>;
  identityReferenceCount: number;
  mountReferenceCapacity?: number | undefined;
}): { hasReferencePort: boolean; identityCount: number; referenceCapacity: number } {
  const refs = args.effectiveValues.referenceImages ?? [];
  const refSlotCount = args.entries.filter((entry) => entry.cls === "reference-image").length;
  const referenceCapacity = Math.max(refSlotCount, args.mountReferenceCapacity ?? 0);
  const identityCount = Math.max(0, args.identityReferenceCount);
  const hasReferencePort = referenceCapacity > 0 || hasEntry(args.entries, "first-frame");
  if (refs.length > 0 && !hasReferencePort) {
    throw new Error(
      `该工作流没有参考图输入口，本次 ${refs.length} 张参考图（含 ${identityCount} 张角色身份参考）无法生效；请换用带参考图输入口的工作流，或去工作流库为该工作流连参考图线`,
    );
  }
  const firstFrameCanConsume =
    refSlotCount === 0 &&
    hasEntry(args.entries, "first-frame") &&
    args.effectiveValues.firstFrame === undefined
      ? 1
      : 0;
  const effectiveIdentityCapacity = referenceCapacity + firstFrameCanConsume;
  if (identityCount > 0 && effectiveIdentityCapacity < identityCount) {
    throw new Error(
      `该工作流只有 ${effectiveIdentityCapacity} 个参考口，放不下 ${identityCount} 个角色身份参考（定妆照/三视图）；请换用参考口更多的工作流，或减少本次参与角色后再试`,
    );
  }
  return { hasReferencePort, identityCount, referenceCapacity };
}

function buildWarningDetails(args: {
  effectiveMode: string | null;
  effectiveValues: WorkshopExposedValues;
  hasReferencePort: boolean;
  identityCount: number;
  referenceCapacity: number;
  reported: Array<string>;
}): Array<EncapsulationWarning> {
  const details: Array<EncapsulationWarning> = [];
  const refs = args.effectiveValues.referenceImages ?? [];
  for (const id of args.reported) {
    if (id === "reference-image" || /^reference-image-\d+$/.test(id)) {
      const reason = args.hasReferencePort
        ? `工作流参考口容量不足（可用 ${args.referenceCapacity} 个，本次参考图 ${refs.length} 张）`
        : "工作流没有参考图输入口，参考图无法落到任何端口";
      details.push({
        code: args.hasReferencePort ? "reference_slots_insufficient" : "reference_port_missing",
        input: id,
        reason,
        suggestion: args.hasReferencePort
          ? "请换用参考口更多的工作流，或减少参考图/角色数量后再试"
          : "请换用带参考图输入口的工作流，或去工作流库为该工作流连参考图线",
      });
      continue;
    }
    details.push({
      code: "unmatched_input",
      input: id,
      reason: "工作流没有连到对应端口的线，值无法落下",
      suggestion: "请到工作流库给该工作流连线，或换用其它工作流",
    });
  }
  return details;
}

function collectReportedUnmatched(args: {
  effectiveMode: string | null;
  effectiveValues: WorkshopExposedValues;
  entries: ReadonlyArray<{ cls: string; id: string }>;
  mountReferenceCapacity: number | undefined;
  resolved: Record<string, string | null>;
  sizeSource: SizeSource | null;
  unmatched: Array<string>;
}): Array<string> {
  const reported = new Set(args.unmatched);
  const refs = args.effectiveValues.referenceImages ?? [];
  const refSlotCount = args.entries.filter((entry) => entry.cls === "reference-image").length;
  const referenceCapacity = Math.max(refSlotCount, args.mountReferenceCapacity ?? 0);
  const refUnlanded = isReferenceUnlanded({
    hasExplicitFirstFrame: args.effectiveValues.firstFrame !== undefined,
    hasFirstFramePort: hasEntry(args.entries, "first-frame"),
    referenceCapacity,
    refSlotCount,
    refs,
  });
  if (refUnlanded) {
    reported.add("reference-image");
  }
  addVideoUnmatched({
    effectiveMode: args.effectiveMode,
    effectiveValues: args.effectiveValues,
    entries: args.entries,
    refUnlanded,
    refs,
    reported,
  });
  addSizeUnmatched({
    entries: args.entries,
    reported,
    resolved: args.resolved,
    sizeSource: args.sizeSource,
    sizeValue: args.effectiveValues.size,
  });
  addCustomUnmatched({ entries: args.entries, reported, values: args.effectiveValues });
  return [...reported];
}

/** 组装工坊对外参数 → workflowInputs（**只落作者连过线的端口**）。
 *
 *  规则：
 *   • 作者画过线的口：用户给了值就落到那条线指向的端口；线说了算；
 *   • 没画线的口：**不认用户值**（没有落点可落，不替作者猜）—— 工作流图内自带的
 *     默认值照旧生效，与「未连线的口就用工作流自己的默认值」一致；
 *   • 用户给了值却落不下去（未连线 / 断开 / 端口已消失）：记进 `unmatched`，
 *     不凭空造端口。
 */
export function buildEncapsulatedInputs(args: {
  contractIds?: ReadonlyArray<string> | undefined;
  /** 模式契约声明的尺寸来源（模式级默认；工作流级 `paramMap.sizeSource` 优先）。 */
  contractSizeSource?: SizeSource | null | undefined;
  /** 本次参考图里身份参考（定妆照/三视图）的数量；用于槽位不足时阻断并点名。 */
  identityReferenceCount?: number;
  io: WorkflowIOMap | null | undefined;
  mode: string | null | undefined;
  mountReferenceCapacity?: number | undefined;
  paramMap: unknown;
  table?: SizePresetTable;
  values: WorkshopExposedValues;
}): EncapsulatedInputs {
  const {
    io,
    paramMap,
    mode,
    values,
    contractIds,
    table = DEFAULT_SIZE_PRESET_TABLE,
    mountReferenceCapacity,
  } = args;
  if (!io || typeof io !== "object") {
    return { workflowInputs: [], unmatched: [], resolved: {}, blocked: [], warnings: [] };
  }
  const { effectiveValues, sizeSource } = effectiveValuesFor({
    contractSizeSource: args.contractSizeSource,
    mode,
    paramMap,
    values,
  });
  const effectiveMode = mode ?? null;
  const entries = buildParamEntries(io, { mode: effectiveMode, contractIds });
  const mapping = parseParamMapping(paramMap);
  const resolved = resolveMapping(entries, io, mapping, effectiveMode);
  const warnings: Array<string> = [];
  const { inputs, unmatched, blocked } = applyParamMapping({
    io,
    entries,
    mapping,
    mode: effectiveMode,
    table,
    values: toContractValues({
      io,
      mode: effectiveMode,
      values: effectiveValues,
      resolved,
      entries,
      table,
      warnings,
    }),
  });
  const reported = collectReportedUnmatched({
    effectiveMode,
    effectiveValues,
    entries,
    mountReferenceCapacity,
    resolved,
    sizeSource,
    unmatched,
  });

  const { identityCount, referenceCapacity } = assertReferenceCapacity({
    effectiveValues,
    entries,
    identityReferenceCount: args.identityReferenceCount ?? values.identityReferenceCount ?? 0,
    mountReferenceCapacity,
  });

  const warningDetails = buildWarningDetails({
    effectiveMode,
    effectiveValues,
    hasReferencePort: referenceCapacity > 0 || hasEntry(entries, "first-frame"),
    reported,
    identityCount,
    referenceCapacity,
  });

  return {
    workflowInputs: inputs,
    unmatched: reported,
    resolved,
    blocked,
    warnings,
    ...(warningDetails.length > 0 ? { warningDetails } : {}),
  };
}

/* ── unmatched 的用户口径 ──────────────────────────────────────────────
 *
 * `unmatched` 里是**契约口 id**（prompt / size-width / reference-image-2…），
 * 直接给用户看等于没说。三个调用点（工坊控制器 / 镜头生图 / 视频生成）共用
 * 这一份翻译，避免各写各的措辞。 */

/** 预制契约口 id → 用户口径名。 */
const UNMATCHED_LABELS: Record<string, string> = {
  prompt: "正向提示词",
  negative: "负向提示词",
  size: "尺寸",
  "first-frame": "首帧",
  "last-frame": "尾帧",
  duration: "时长",
  seed: "种子",
  "lora-name": "角色 LoRA",
  "lora-strength": "LoRA 强度",
};

/** 参考图口（reference-image / reference-image-2 …）统一叫「参考图」；
 *  其余 id 命预制表，自定义口没有内置名，原样展示 id。 */
function unmatchedLabel(id: string): string {
  if (id === "reference-image" || /^reference-image-\d+$/.test(id)) {
    return "参考图";
  }
  const loraClass = loraClassOf(id);
  if (loraClass !== null) {
    const base = UNMATCHED_LABELS[loraClass] ?? loraClass;
    const slot = loraSlotIndex(id);
    return slot > 1 ? `${base} ${slot}` : base;
  }
  return UNMATCHED_LABELS[id] ?? `自定义口 ${id}`;
}

/** unmatched 契约口 → 一句可行动的提示；全部落了端口（空数组）返回 null。
 *
 *  「给了值却落不到端口」意味着该值**没有生效**（工作流用图内默认值顶上），
 *  静默就是「改了没反应」（规范 10 §10.3.1 降级不得静默）—— 调用方拿到
 *  非空结果必须展示给用户。 */
export function describeUnmatchedInputs(unmatched: ReadonlyArray<string>): string | null {
  if (unmatched.length === 0) {
    return null;
  }
  const seen = new Set<string>();
  const labels: Array<string> = [];
  for (const id of unmatched) {
    const label = unmatchedLabel(id);
    if (seen.has(label)) {
      continue;
    }
    seen.add(label);
    labels.push(label);
  }
  return `以下设置本次未生效（工作流没有连到对应端口的线，已沿用工作流内默认值）：${labels.join("、")}。可到工作流库给该工作流连线，或换用其它工作流`;
}

/** blocked 尺寸比例口 → 一句对齐校验失败格式的可行动提示（多条逐行）。
 *
 *  「候选列表拿不到」不是配置错误而是**环境不可用**（ComfyUI 不可达且两层
 *  object_info 缓存都没有基线兜底）——发猜测值必被服务端拒收，调用方在入队
 *  前拦下并把这段话直接给用户。 */
export function describeBlockedComboInputs(blocked: ReadonlyArray<BlockedComboInput>): string {
  return blocked
    .map(
      (b) =>
        `  · 节点 ${b.nodeId} 的「${b.name}」输入：候选列表不可得（ComfyUI 不可达且无本地缓存），已拦下入队；请先启动 ComfyUI 后重试`,
    )
    .join("\n");
}
