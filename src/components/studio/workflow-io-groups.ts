/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * 工作流 IO 的**分组与预设**（`workflow-io.ts` 的拆分件）：DimensionGroup / VideoGroup 推断、尺寸与视频预设表、
 * `parseRatioFromLabel` / `dimsForRatio` / `pickClarityPreset` 等与「具体某条对外参数」无关的聚合规则。主模块保留
 * IO 模型与逐条推断并 re-export，消费者路径不变（§12.18）；依赖方向：本文件 → controls / keywords 叶子 + 外部 lib，**不**回指主模块（§12.7）。
 */
import {
  CLARITY_SUBGROUP_LABELS,
  DEFAULT_ALIGN_MULTIPLE,
  SIZE_CLARITY_PRESETS,
  SIZE_RATIO_PRESETS,
  clarityKindOfLabel,
  megapixelDims,
  megapixelLabel,
  megapixelTierOfLabel,
  normalizeAlignMultiple,
  nearestRatioPreset,
  parseMegapixelLabel,
  resolutionDims,
  resolutionTierOfLabel,
  sizeSpecFromDims,
  type ClarityKind,
  type SizePresetTable,
  type SizeScene,
  type SizeSpec,
} from "~/lib/media/size-presets";
import { isRecord } from "~/lib/is-record";
import { resolveEntryDefault } from "~/lib/workflow/workflow-io-types";
import { widgetSlot } from "~/lib/comfyui/raw-overrides";
import type { WorkflowIOMap, WorkflowIOEntry } from "~/lib/workflow/workflow-io-types";
import type { ControlKind } from "./workflow-io-controls";
import {
  isDimAspect,
  isDimHeight,
  isDimMegapixels,
  isDimMultiple,
  isDimWidth,
  isVideoAspect,
  isVideoLength,
  isVideoQuality,
} from "./workflow-io-keywords";

/* 参数**分组**的推断：自定义工作流常暴露一组强耦合 widget，用户更愿当成一个「范式」来调，而不是 N 个输入框。
 *   • 尺寸组 —— `width` + `height`：分开编辑 W/H，或选比例 + 清晰度由表单算回 W/H。
 *   • 视频组 —— `length` + `aspect` + `quality`：逐个编辑，或从预设选时长 / 画质 / 比例写回。
 * 推断**纯按名字 / 标签**（与 `numericBounds` 同口径），分组由唯一消费方 `DynamicWorkflowForm` 发现，
 * 命中的 widget 随后从通用逐行渲染里摘掉（width/height 不会出现两次）。 */

/** 富化后的 widget 条目，由 `splitWorkflowIO().widgetInputs` 产出。 */
export type EnrichedWidget = WorkflowIOEntry & {
  control: ControlKind;
  /** 控件种类是**推断**出来的（条目没有声明 ComfyUI 类型）。
   *  区别于「声明的类型」（富化链路给的 INT / FLOAT / STRING / COMBO …）。
   *  推断控件只保证能编辑，不保证与 ComfyUI 真类型一致——
   *  `defaultInputValues` 据此**不**给推断出的数值控件造默认值，避免离线时
   *  静默下发一个猜出来的数字（见该函数的注释）。 */
  controlInferred?: boolean;
  ioKey: string;
};

export type DimensionGroup = {
  /** ResolutionSelector 风格的成对项 —— 渲染「比例 + 像素」快捷选择器，
   *  直接写进那两个暴露出来的 widget。 */
  aspect?: EnrichedWidget;
  groupId: string;
  height?: EnrichedWidget;
  kind: "dimension";
  megapixels?: EnrichedWidget;
  /** 倍数（upscale multiple）—— 存在时并入「比例 + 像素」popover 的
   *  第三段，而不是散落成独立数字框。 */
  multiple?: EnrichedWidget;
  /** 常规的 W/H 成对项 —— 渲染「比例 + 清晰度」选择器。 */
  width?: EnrichedWidget;
};

export type VideoGroup = {
  aspect?: EnrichedWidget;
  groupId: string;
  kind: "video";
  length?: EnrichedWidget;
  quality?: EnrichedWidget;
};

export type InferredGroup = DimensionGroup | VideoGroup;

/* ── Dimension presets (比例 + 分辨率 / 比例 + 百万像素 + 倍数 → 宽高) ──
 * 尺寸对外只表达两类等价形式，可互算（`lib/size-presets` 的 `toMegapixelSpec`）：比例 + 分辨率（1k/2k/4k，
 * 按**场景**查表：图片 = AI 出图口径，视频 = 显示器 / 视频行业标准）；比例 + 百万像素 + 倍数（1M/2M/4M ×
 * 对齐倍数 8/16/32/64）。`DIM_CLARITY_PRESETS` 是**档位目录**（不含具体像素），`kind` 区分子类，具体宽高由
 * `dimsForRatio` 按场景现查；表允许用户在设置页「尺寸配置表」里改（读写经
 * `/api/size-presets`，本机覆盖落 `data/size-presets.json`）。 */

/** 比例预设（与 `SIZE_RATIO_PRESETS` 同源；保留旧名以免全库改 import）。
 *
 *  标注成**非空数组**（与源表同一口径）：首项即默认档，调用点「`find` 没命中
 *  就回退首档」直接取 `[0]` 即可，不必再补 `!`。 */
export const DIM_RATIO_PRESETS: [
  { label: string; ratio: number },
  ...Array<{
    label: string;
    ratio: number;
  }>,
] = SIZE_RATIO_PRESETS;

/** 「像素」大类下的两个子类：分辨率（1k/2k/4k）与百万像素（1M/2M/4M）。
 *
 *  **档位目录只有一个出处**：`lib/size-presets` 的 `SIZE_CLARITY_PRESETS`。
 *  这里保留 studio 视图一直在用的形状（`kind` + `label` + `totalPixels`）做一层
 *  再导出，避免同一份档位表在视图层再抄一遍（抄一份就必然漂移）。 */
export type DimClarityPreset = {
  kind: ClarityKind;
  /** 弹层芯片上显示的标签（如 "1k"、"1M"）。 */
  label: string;
  /** 百万像素的种类：总像素数（宽 × 高）。 */
  totalPixels?: number;
};

const dimClarityPresetOf = (preset: (typeof SIZE_CLARITY_PRESETS)[number]): DimClarityPreset => ({
  kind: preset.kind,
  label: preset.label,
  ...(preset.megapixels === undefined ? {} : { totalPixels: preset.megapixels * 1_000_000 }),
});

/* 首项单独映射、其余走 `map` —— 这样类型是**非空数组**，`[0]` 即默认档
 * （与 `SIZE_CLARITY_PRESETS` 同一口径）。 */
export const DIM_CLARITY_PRESETS: [DimClarityPreset, ...Array<DimClarityPreset>] = [
  dimClarityPresetOf(SIZE_CLARITY_PRESETS[0]),
  ...SIZE_CLARITY_PRESETS.slice(1).map(dimClarityPresetOf),
];

/* 两张表的**首档默认值**具名导出：「`find` 没命中就回退首档」在
 * `DimensionControl`（两处）、`AspectMegapixelControl`、`VideoField`、
 * `VideoControl` 各写了一遍，这里是「首档是什么」这个事实的唯一出处。 */
export const DEFAULT_DIM_RATIO_PRESET: (typeof DIM_RATIO_PRESETS)[number] = DIM_RATIO_PRESETS[0];

export const DEFAULT_DIM_CLARITY_PRESET: DimClarityPreset = DIM_CLARITY_PRESETS[0];

/** 清晰度标签 → 预设（含**自由百万像素值**）：档位目录里有就用它，`"2.5M"` 这类档位外的值按同一形状现造
 *  （`dimsForRatio` 只读 `kind` 与 `totalPixels`，走同一条换算路径）。识别不出才回退第一档。
 *  必须走这一处：否则 `DIM_CLARITY_PRESETS.find(...)` 找不到就回退，用户填的 2.5 会悄悄变回 1k。 */
export function clarityPresetFor(label: string): DimClarityPreset {
  const known = DIM_CLARITY_PRESETS.find((preset) => preset.label === label);
  if (known) {
    return known;
  }
  const megapixels = parseMegapixelLabel(label);
  return megapixels === null
    ? DEFAULT_DIM_CLARITY_PRESET
    : { kind: "megapixel", label, totalPixels: megapixels * 1_000_000 };
}

/** 「像素」大类下两个子类的显示名（与 `size-presets` 同一份）。 */
export const CLARITY_SUBGROUP_OF_KIND: Record<DimClarityPreset["kind"], string> =
  CLARITY_SUBGROUP_LABELS;

export { clarityKindOfLabel, megapixelTierOfLabel, resolutionTierOfLabel };

/* ── ResolutionSelector 的快捷预设 ──
 *  有些自定义节点（如 ResolutionSelector）不暴露原始 width/height，而是 `aspect_ratio`（COMBO，
 *  值形如 "16:9 (Widescreen)" 的标签字符串）加 `megapixels`（FLOAT，1 ≈ 100 万总像素）；从这两个值推不出 W/H。
 *  `parseRatioFromLabel` 让选择器仍能从工作流特有的标签字符串里认出**真实**比例 —— 写法不同（"16:9 宽屏"）也能高亮对，而不是静默落到「自定义」。 */
export const ASPECT_RATIO_LABEL_PRESETS: [
  { label: string; ratio: number; value: string },
  ...Array<{ label: string; ratio: number; value: string }>,
] = [
  { label: "1:1", value: "1:1 (Square)", ratio: 1 },
  { label: "4:3", value: "4:3 (Standard)", ratio: 4 / 3 },
  { label: "3:2", value: "3:2 (Photo)", ratio: 3 / 2 },
  { label: "16:9", value: "16:9 (Widescreen)", ratio: 16 / 9 },
  { label: "21:9", value: "21:9 (Ultrawide)", ratio: 21 / 9 },
  { label: "9:16", value: "9:16 (Portrait)", ratio: 9 / 16 },
  { label: "2:3", value: "2:3 (Portrait Photo)", ratio: 2 / 3 },
];
/** 比例标签预设的首项（同上，「回退首档」的唯一出处）。 */
export const DEFAULT_ASPECT_RATIO_LABEL_PRESET = ASPECT_RATIO_LABEL_PRESETS[0];

export const MEGAPIXEL_VALUE_PRESETS: Array<{ label: string; value: number }> = [
  { label: "1M", value: 1 },
  { label: "2M", value: 2 },
  { label: "4M", value: 4 },
];

/** 从自由形式的比例标签（"16:9 (Wide)"）里取出数值化的宽高比。
 *  字符串里没有可识别的比例时返回 null。 */
export function parseRatioFromLabel(value: string): number | null {
  const match = /(?<width>\d+(?:\.\d+)?)\s*[:x×]\s*(?<height>\d+(?:\.\d+)?)/.exec(value);
  if (!match) {
    return null;
  }
  const w = Number(match.groups?.width);
  const h = Number(match.groups?.height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return null;
  }
  return w / h;
}

/** 给定目标比例 + 清晰度预设 + 场景，返回具体 `{width, height}`。分辨率档：查「场景 × 比例 × 档位」
 *  表，表里的值就是该场景 1k/2k/4k 的口径（图片与视频不同），不做网格吸附、不做区间钳制（超宽 4k 档的
 *  5120 宽是用户明确要的值）。百万像素档：`totalPixels = w*h` 与 `w/h = ratio` 联立后再落到用户选的倍数
 *  网格上（视频 / SDXL 管线通常要求宽高是 64 的倍数）。传数字（旧签名）按「显式长边」处理。 */
export function dimsForRatio(
  ratio: number,
  presetOrBase: DimClarityPreset | number,
  alignMultiple: number = DEFAULT_ALIGN_MULTIPLE,
  scene: SizeScene = "image",
  table?: SizePresetTable,
): { height: number; width: number } {
  /* 防退化 / 缺失的比例：NaN / 0 / 负数一律回落到 1:1 正方形，
   * 表单拿到的永远是一个有限值。 */
  const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;

  if (typeof presetOrBase === "number") {
    const horizontal = safeRatio >= 1;
    return {
      width: Math.max(1, Math.round(horizontal ? presetOrBase : presetOrBase * safeRatio)),
      height: Math.max(1, Math.round(horizontal ? presetOrBase / safeRatio : presetOrBase)),
    };
  }

  if (clarityKindOfLabel(presetOrBase.label) === "resolution") {
    const tier = resolutionTierOfLabel(presetOrBase.label) ?? "1k";
    return resolutionDims(scene, safeRatio, tier, table);
  }

  return megapixelDims(
    safeRatio,
    (presetOrBase.totalPixels ?? 1_000_000) / 1_000_000,
    normalizeAlignMultiple(alignMultiple),
  );
}

/** 由宽高反解最接近的清晰度档（跨分辨率 / 百万像素两个子类）：用曼哈顿距离比较「该档位经
 *  `dimsForRatio` 还原的宽高」与输入的差，故正反两个方向必须传同一套 `alignMultiple` / `scene`，
 *  否则会落在两档之间（表现为「选了 1k，回读却高亮 2M」）。平手按声明顺序取第一个（确定性）。 */
export function pickClarityPreset(
  width: number,
  height: number,
  alignMultiple: number = DEFAULT_ALIGN_MULTIPLE,
  scene: SizeScene = "image",
  table?: SizePresetTable,
): DimClarityPreset {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return DEFAULT_DIM_CLARITY_PRESET;
  }
  const alignM = normalizeAlignMultiple(alignMultiple);
  const ratio = width / height;
  let best: DimClarityPreset = DEFAULT_DIM_CLARITY_PRESET;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const preset of DIM_CLARITY_PRESETS) {
    const { width: dw, height: dh } = dimsForRatio(ratio, preset, alignM, scene, table);
    const dist = Math.abs(width - dw) + Math.abs(height - dh);
    if (dist < bestDist) {
      best = preset;
      bestDist = dist;
    }
  }
  return best;
}

/** 从 widget 清单里认出「尺寸型」分组，支持两种范式：`width` + `height`（经典「比例 + 清晰度」选择器），
 *  或 `aspect_ratio` + `megapixels`（「比例 + 像素」快捷选择，直接写进那两个暴露的 widget，如 ResolutionSelector）。 */
export function inferDimensionGroup(widgets: Array<EnrichedWidget>): DimensionGroup | null {
  const widthWidgets = widgets.filter(
    (entry) => (entry.control === "int" || entry.control === "float") && isDimWidth(entry),
  );
  const heightWidgets = widgets.filter(
    (entry) => (entry.control === "int" || entry.control === "float") && isDimHeight(entry),
  );
  /* 解构 + 明确守卫：`[0]` 与「数组非空」是同一个判据，写两遍就得多一个 `!`。 */
  const [width, height] = [widthWidgets[0], heightWidgets[0]];
  if (width && height) {
    if (width.ioKey === height.ioKey) {
      return null;
    }
    return {
      kind: "dimension",
      groupId: `dim:${width.ioKey}|${height.ioKey}`,
      width,
      height,
    };
  }

  /* ResolutionSelector-style: the user exposed "宽高比" + "百万像素" instead
   *      *  原始的 width/height。这里**不**要求特定的控件种类：这些 pin 通常是
   *      *  COMBO/FLOAT，但 IO 整理时 ComfyUI 离线的话，它们会以无类型的 "text" 到来。 */
  const aspectWidgets = widgets.filter(isDimAspect);
  const mpWidgets = widgets.filter(isDimMegapixels);
  const [aspect, megapixels] = [aspectWidgets[0], mpWidgets[0]];
  if (aspect && megapixels) {
    if (aspect.ioKey === megapixels.ioKey) {
      return null;
    }
    /* 倍数（可选伴随）：存在时并入组合 popover 的第三段。 */
    const multiple = widgets.find(
      (w) => w.ioKey !== aspect.ioKey && w.ioKey !== megapixels.ioKey && isDimMultiple(w),
    );
    return {
      kind: "dimension",
      groupId: `aspect-mp:${aspect.ioKey}|${megapixels.ioKey}${multiple ? `|${multiple.ioKey}` : ""}`,
      aspect,
      megapixels,
      multiple,
    };
  }

  return null;
}

/** 从 widget 清单里认出「时长 + 比例 + 质量」的视频分组。 */
export function inferVideoGroup(widgets: Array<EnrichedWidget>): VideoGroup | null {
  const len = widgets.filter(isVideoLength);
  const asp = widgets.filter(isVideoAspect);
  const quality = widgets.filter(isVideoQuality);
  const [length] = len;
  if (!length) {
    return null;
  }
  /* 同 ioKey 防撞（与 inferDimensionGroup 的同 key 守卫同一意图）：有的节点会
   * 把两个同名 pin（同 ioKey，如 `value_1`）分别标成「时长」「比例」，或一个
   * pin 的名字 / 标签同时命中两个角色关键字 —— 不设防的话 VideoControl 会拿
   * 同一个 ioKey 当 React key 渲染两行（重复 key 告警，子元素复制 / 丢失），
   * set 也会互相覆盖。按「时长 → 比例 → 画质」的顺序取候选，**同一 ioKey 只进
   * 一组**；比例 / 画质被撞得一个不剩时整组不认，退回通用逐行渲染。 */
  const taken = new Set<string>([length.ioKey]);
  const aspect = asp.find((candidate) => !taken.has(candidate.ioKey));
  if (aspect) {
    taken.add(aspect.ioKey);
  }
  const qualityFirst = quality.find((candidate) => !taken.has(candidate.ioKey));
  if (!aspect && !qualityFirst) {
    return null;
  }
  return {
    kind: "video",
    groupId: `video:${length.ioKey}|${aspect?.ioKey ?? ""}|${qualityFirst?.ioKey ?? ""}`,
    length,
    aspect,
    quality: qualityFirst,
  };
}

/** 跑两次推断，并在视频扫描里排除尺寸 pin ——
 *  同一个 widget 永远不会同属两组。返回命中的分组，
 *  以及它们消费掉的完整 ioKey 集合（调用方据此把那些 pin 的通用逐行渲染抑制掉）。 */
export function inferGroups(widgets: Array<EnrichedWidget>): {
  dimension: DimensionGroup | null;
  groupedKeys: Set<string>;
  video: VideoGroup | null;
} {
  const dimension = inferDimensionGroup(widgets);
  /* 尺寸组可能是 W/H 成对，也可能是别的形态，
   *  the 宽高比 + 百万像素 pair, so collect whichever pins it actually holds
   *  而不是假定一定存在 `width`/`height`。 */
  const dimKeys = new Set<string>();
  if (dimension) {
    if (dimension.width) {
      dimKeys.add(dimension.width.ioKey);
    }
    if (dimension.height) {
      dimKeys.add(dimension.height.ioKey);
    }
    if (dimension.aspect) {
      dimKeys.add(dimension.aspect.ioKey);
    }
    if (dimension.megapixels) {
      dimKeys.add(dimension.megapixels.ioKey);
    }
    if (dimension.multiple) {
      dimKeys.add(dimension.multiple.ioKey);
    }
  }
  const rest = widgets.filter((widget) => !dimKeys.has(widget.ioKey));
  const video = inferVideoGroup(rest);
  const groupedKeys = new Set<string>(dimKeys);
  if (video) {
    if (video.length) {
      groupedKeys.add(video.length.ioKey);
    }
    if (video.aspect) {
      groupedKeys.add(video.aspect.ioKey);
    }
    if (video.quality) {
      groupedKeys.add(video.quality.ioKey);
    }
  }
  return { dimension, video, groupedKeys };
}

/** 这条工作流的**图内默认尺寸** → 工坊 `SizeSpec`（ISSUE #4550）。
 *
 *  两级取数：① 暴露面（`io` 的 widget 条目）—— 作者暴露了尺寸口时，模式覆盖
 *  与图内 defaultValue 都在这里（分组判据与 `inferDimensionGroup` **同一份**，
 *  另算一遍必然漂移）；② 暴露面没给尺寸口时（多数工作流没暴露），从 RAW 图
 *  直读节点的 `widgets_values` —— 名字判据同源（`isDim*`），槽位序与
 *  raw-overrides 的 `widgetSlot` 同一口径。
 *
 *  认不出（没有尺寸组 / 关键值缺失或非法）返回 `null` —— 调用方回退
 *  `DEFAULT_SHOT_SIZE`，不冒充「工作流配了默认尺寸」。 */
export function workflowDefaultSizeSpec(args: {
  /** 暴露面（`detail.workflowIO` 富化列）；作者暴露了尺寸口时优先走这里。 */
  io?: WorkflowIOMap | null;
  mode?: string | null;
  /** RAW（UI 格式）工作流 JSON；暴露面没有尺寸口时从这里直读图内默认。 */
  rawJson?: unknown;
}): SizeSpec | null {
  /* ── ① 暴露面 ── */
  const fromIo = sizeSpecFromIoEntries(args.io, args.mode);
  if (fromIo !== null) {
    return fromIo;
  }
  /* ── ② RAW 图直读 ── */
  return args.rawJson === undefined ? null : sizeSpecFromRawJson(args.rawJson);
}

/** 把暴露面 widget 条目喂给分组判据（`splitWorkflowIO` 的 widgetInputs 同形；
 *  本模块不回指主模块（§12.7），这里只做最小收窄：width/height 分支消费
 *  `int` / `float` 两档 control，按**声明的类型**映射（inferDimensionGroup 的
 *  判据口径），aspect-mp 分支只看名字判据不受影响。 */
function ioToWidgets(io: WorkflowIOMap | null | undefined): Array<EnrichedWidget> {
  const out: Array<EnrichedWidget> = [];
  for (const [ioKey, entry] of Object.entries(io ?? {})) {
    if (entry.direction !== "input" || entry.kind === "output") {
      continue;
    }
    const declared = typeof entry.type === "string" ? entry.type.toUpperCase() : "";
    out.push({
      ...entry,
      control: declared === "INT" ? "int" : declared === "FLOAT" ? "float" : "text",
      ioKey,
    });
  }
  return out;
}

/** 暴露面路径：widget 条目 → 尺寸组 → SizeSpec。 */
function sizeSpecFromIoEntries(
  io: WorkflowIOMap | null | undefined,
  mode?: string | null,
): SizeSpec | null {
  const group = inferDimensionGroup(ioToWidgets(io));
  if (group === null) {
    return null;
  }
  if (group.width !== undefined && group.height !== undefined) {
    const width = Number(resolveEntryDefault(group.width, mode));
    const height = Number(resolveEntryDefault(group.height, mode));
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return sizeSpecFromDims(width, height);
    }
    return null;
  }
  if (group.aspect !== undefined && group.megapixels !== undefined) {
    return specFromAspectValues({
      aspectValue: resolveEntryDefault(group.aspect, mode),
      megapixelsValue: resolveEntryDefault(group.megapixels, mode),
      multipleValue: group.multiple ? resolveEntryDefault(group.multiple, mode) : undefined,
    });
  }
  return null;
}

/** aspect 标签 + 像素值 (+ 倍数) → SizeSpec；关键值非法 → null。 */
function specFromAspectValues(args: {
  aspectValue: unknown;
  megapixelsValue: unknown;
  multipleValue?: unknown;
}): SizeSpec | null {
  const aspectLabel = typeof args.aspectValue === "string" ? args.aspectValue : "";
  const ratio = aspectLabel === "" ? null : parseRatioFromLabel(aspectLabel);
  const megapixels = Number(args.megapixelsValue);
  if (ratio === null || !(megapixels > 0)) {
    return null;
  }
  const multipleRaw = Number(args.multipleValue);
  return {
    clarity: megapixelLabel(megapixels),
    multiple: Number.isFinite(multipleRaw)
      ? normalizeAlignMultiple(multipleRaw)
      : DEFAULT_ALIGN_MULTIPLE,
    ratio: nearestRatioPreset(ratio).label,
  };
}

/** 守卫式收窄：RAW 图节点 → 控件槽位读取的最小视图。
 *  inputs 只保留具名控件（name 非空字符串），不收连线输入的杂项形状。 */
function asNodeSlotView(value: unknown): {
  inputs: Array<{ name: string; widget?: unknown }>;
  widgets: Array<unknown>;
} | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawInputs = value.inputs;
  const rawWidgets = value.widgets_values;
  if (!Array.isArray(rawInputs) || !Array.isArray(rawWidgets)) {
    return null;
  }
  const inputs: Array<{ name: string; widget?: unknown }> = [];
  for (const item of rawInputs) {
    if (!isRecord(item)) {
      continue;
    }
    const name = item.name;
    if (typeof name !== "string" || name === "") {
      continue;
    }
    inputs.push({ name, widget: item.widget });
  }
  return { inputs, widgets: rawWidgets };
}
/** RAW 图直读：扫顶层节点的控件输入，认出尺寸组并取图内值（#4550）。
 *
 *  槽位序与 `raw-overrides` 的 `widgetSlot` 同一口径（带 `widget` 标记的输入
 *  顺序）；名字判据就是 `isDim*` 这一份 —— 与暴露面路径、画布组合控件三方
 *  同源。取第一个命中的节点（与 `inferDimensionGroup` 取 `[0]` 的语义一致）。 */
function sizeSpecFromRawJson(rawJson: unknown): SizeSpec | null {
  if (!isRecord(rawJson)) {
    return null;
  }
  const nodes = rawJson.nodes;
  if (!Array.isArray(nodes)) {
    return null;
  }
  for (const raw of nodes) {
    const view = asNodeSlotView(raw);
    if (view === null) {
      continue;
    }
    const findValue = (match: (entry: { name?: string }) => boolean): unknown => {
      for (const input of view.inputs) {
        if (!match(input)) {
          continue;
        }
        const slot = widgetSlot(view, input.name);
        if (slot < 0) {
          continue;
        }
        const value = view.widgets[slot];
        if (value !== undefined && value !== null && value !== "") {
          return value;
        }
      }
      return undefined;
    };
    const width = findValue(isDimWidth);
    const height = findValue(isDimHeight);
    if (width !== undefined && height !== undefined) {
      const w = Number(width);
      const h = Number(height);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return sizeSpecFromDims(w, h);
      }
      continue;
    }
    const aspect = findValue(isDimAspect);
    const megapixels = findValue(isDimMegapixels);
    if (aspect === undefined || megapixels === undefined) {
      continue;
    }
    const spec = specFromAspectValues({
      aspectValue: aspect,
      megapixelsValue: megapixels,
      multipleValue: findValue(isDimMultiple),
    });
    if (spec !== null) {
      return spec;
    }
  }
  return null;
}
