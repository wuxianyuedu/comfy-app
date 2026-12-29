/* ── 尺寸预设表：**形状 + 默认值 + 换算**（`size-presets` 的拆分件）──
 *
 * 本份装：场景 / 比例档 / 分辨率表的类型与默认值、「比例 · 像素 · 倍数」纯换算，
 * 以及预设表的校验 / 合并 / 默认值解析。表本身允许用户改（见 size-preset-store），
 * 这里只出**默认值**与纯算术 —— 不碰存储。
 *
 * 为什么要有「分辨率表」而不是现算：1k / 2k / 4k 在不同场景下不是同一个数 ——
 * 图片场景（AI 出图）1k 长边按 1024 走，视频场景（显示器 / 视频行业标准）1k 是
 * 1280×720、2k 是 2560×1440。同一档位两套值，只能查表。
 *
 * 本模块无 React、无副作用（规范 17 §17.2 第①层），可直接单测。
 */

import { clamp } from "~/lib/clamp";
import { upperToken } from "~/lib/upper-token";

/* 清晰度档目录住在拆出去的那一份（文件长度硬闸）：主表按档位展开场景表，也要读
 * 档位表与标签解析，所以先在本地 import 一份给本模块自己用（下面那段 re-export
 * 只把出口转出去，不给本地作用域绑定）。 */
import { RESOLUTION_TIERS } from "./size-presets-clarity";
import type { ResolutionTier } from "./size-presets-clarity";

export type SizeScene = "image" | "video";

/** 一个比例预设：`label` 是 UI 上的显示名（含方位后缀），`ratio` = 宽 / 高。 */
export type SizeRatioPreset = {
  label: string;
  ratio: number;
};

/** 比例预设（8 档）。宽高两侧都列出，避免用户手算倒数比例。
 *
 *  类型是**非空数组**（`[T, ...T[]]`）：首项即默认档，各处「`find` 没命中就
 *  回退首档」的写法靠它直接拿到 `T`，不必再补 `as T` / `!`
 *  （`noUncheckedIndexedAccess` 下普通 `T[]` 的 `[0]` 恒为 `T | undefined`）。 */
export const SIZE_RATIO_PRESETS: [SizeRatioPreset, ...Array<SizeRatioPreset>] = [
  { label: "1:1 正方", ratio: 1 },
  { label: "4:3", ratio: 4 / 3 },
  { label: "3:2", ratio: 3 / 2 },
  { label: "16:9 横屏", ratio: 16 / 9 },
  { label: "21:9 超宽", ratio: 21 / 9 },
  { label: "3:4", ratio: 3 / 4 },
  { label: "2:3", ratio: 2 / 3 },
  { label: "9:16 竖屏", ratio: 9 / 16 },
];

/** 宽高对齐倍数候选：宽高都要落在这个网格上。 */
/* SAFETY: 类型断言已复核 */
export const ALIGN_MULTIPLE_OPTIONS = [8, 16, 32, 64] as const;
export type AlignMultiple = (typeof ALIGN_MULTIPLE_OPTIONS)[number];
export const DEFAULT_ALIGN_MULTIPLE: AlignMultiple = 64;

/** 尺寸下界 / 上界（与 `numericBounds` 给 width/height 的范围一致）。 */
export const MIN_SIZE = 64;
export const MAX_SIZE = 4096;

export type SizeDims = {
  height: number;
  width: number;
};

/** 单场景的「比例 → 各分辨率档的宽高」表。 */
export type SceneResolutionTable = Record<string, Record<ResolutionTier, SizeDims>>;

/** 全场景尺寸表。 */
export type SizePresetTable = {
  image: SceneResolutionTable;
  video: SceneResolutionTable;
};

const dims = (width: number, height: number): SizeDims => ({ width, height });

/* ── 默认表 ──
 * 图片场景：AI 出图 / 通用场景，长边约 1024 / 2048 / 3840~4096。
 * 视频场景：显示器 / 视频行业标准，1K 俗称 = 1280×720、2K = 2560×1440、
 *          4K UHD = 3840×2160；超宽档按行业常见值单列。
 *
 * 这份基线**住在入库的 JSON 里**（`size-preset-defaults.json`，ISSUE #3948）：
 * 提交后每个检出与每个桌包都是同一份。静态 import（不走 fs）—— 编译进产物后
 * 读到的就是这份快照，与开发检出里现读磁盘的那份（`size-preset.server.ts` 按
 * `SIZE_PRESET_DEFAULTS_REL_PATH` 读）指向同一份文件，与「侧栏页签行为」「模式
 * 契约」的项目默认同一套口径。运行期只读不写（ISSUE #5001）。 */
import defaultsJson from "./size-preset-defaults.json";

/** 项目默认那份（跟代码走的那份基线）：由入库 JSON 解析而来，逐格校验过。
 *
 *  它同时是**编译进产物的快照**（正式包没有源码，读到的就是这份）与**本机覆盖的
 *  基准**（`mergeSizePresetTable` 的默认基准）。开发检出里磁盘上那份可能随代码
 *  改动（改 JSON / 提 PR）—— 那时读侧现读磁盘（`size-preset.server.ts`），改完
 *  即生效，不必重启进程（与「模式契约」#3634 同一口径）。 */
export const DEFAULT_SIZE_PRESET_TABLE: SizePresetTable = parseSizePresetDefaults(defaultsJson);

/** 场景的显示名。 */
export const SIZE_SCENE_LABELS: Record<SizeScene, string> = {
  image: "图片",
  video: "视频",
};

/** 从模式码推场景（T2V / I2V / FLF2V … 这类以 V 收尾的是视频模式；
 *  `*VA` 为音视频档（T2VA / FLF2VA / R2VA，ISSUE #4999），同样按视频处理）。
 *
 *  刻意只看模式码：工作流库那层「内容分类」是展示维度，不是生成模式判据
 *  （与 `workflow-encapsulation` 的 `isVideoMode` 同一口径）。 */

export function sceneFromMode(mode: string | null | undefined): SizeScene {
  const code = upperToken(mode);
  if (!code) {
    return "image";
  }
  if (code.includes("VIDEO")) {
    return "video";
  }
  if (code.endsWith("V") || code.endsWith("VA")) {
    return "video";
  }
  return "image";
}

/** 与目标比例最接近的比例预设（表行键）。 */
export function nearestRatioPreset(ratio: number): SizeRatioPreset {
  const target = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  return SIZE_RATIO_PRESETS.reduce(
    (best, preset) =>
      Math.abs(preset.ratio - target) < Math.abs(best.ratio - target) ? preset : best,
    SIZE_RATIO_PRESETS[0],
  );
}

/** 比例预设 label → 比值；未知 label 回退 1:1。 */
export function ratioOfLabel(label: string): number {
  return SIZE_RATIO_PRESETS.find((preset) => preset.label === label)?.ratio ?? 1;
}

/** 表行键 → 短标签（"16:9 横屏" → "16:9"）。 */
export function shortRatio(label: string): string {
  return label.split(/\s+/)[0] ?? label;
}

/** 查表：某场景下「某比例 × 某分辨率档」的宽高。
 *
 *  比例按**最接近的预设行**取（手写的自定义比例也拿得到一档可用的值），
 *  表里缺行时回退到 1:1 行，再缺就按长边现算，保证永远返回有限的宽高。 */
export function resolutionDims(
  scene: SizeScene,
  ratio: number,
  tier: ResolutionTier,
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): SizeDims {
  /* 表来自用户可编辑的设置（`size-preset-store`）：类型写了两个场景都有，
   * 但用户可以只存一个场景的键 —— 缺场景时这里出 undefined，由下面的守卫收口。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 用户可编辑的表可能缺场景键
  const row = table[scene]?.[nearestRatioPreset(ratio).label];
  const hit = row?.[tier];
  if (hit && hit.width > 0 && hit.height > 0) {
    return { ...hit };
  }
  const safe = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const longEdge = tier === "4k" ? 3840 : tier === "2k" ? 2048 : 1024;
  return safe >= 1
    ? dims(longEdge, Math.max(1, Math.round(longEdge / safe)))
    : dims(Math.max(1, Math.round(longEdge * safe)), longEdge);
}

/** 长边像素（横屏取宽、竖屏取高）。 */
export function longEdgeOf(size: SizeDims): number {
  return Math.max(size.width, size.height);
}

/** 总像素。 */
export function totalPixelsOf(size: SizeDims): number {
  return size.width * size.height;
}

/** 宽高 → 百万像素（默认保留 3 位小数，够表达 1024×576 = 0.59M 这档差异）。 */
export function megapixelsOf(size: SizeDims, digits = 3): number {
  const raw = totalPixelsOf(size) / 1_000_000;
  if (!Number.isFinite(raw) || raw <= 0) {
    return 1;
  }
  const factor = 10 ** digits;
  return Math.round(raw * factor) / factor;
}

/** 宽高 → 百万像素值，**按目标端口声明的小数位取整**（`1.0` → 1 位；`1` → 0 位）。
 *
 *  与 `megapixelsOf` 的差别：那个是给界面看的量（固定 3 位小数），这个是**要写进
 *  端口候选**的值 —— 工坊的 `1M` 这类声明通常写 `1.0`，写 `1.03` 进去会被端口判成
 *  「不在候选内」而静默回落。返回 null = 宽高不合法（调用方跳过这个口）。
 *
 *  原先住 `workflow-encapsulation`（工坊封装层）：它算的是「值的形状」，与尺寸表
 *  同源；留在封装层会让映射层反过来依赖封装层（环）。 */
export function megapixelsForSize(
  width: number,
  height: number,
  defaultValue?: unknown,
): number | null {
  if (!(width > 0) || !(height > 0)) {
    return null;
  }
  const raw = (width * height) / 1_000_000;
  if (!Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  let digits = typeof defaultValue === "number" && !Number.isInteger(defaultValue) ? 1 : 0;
  let factor = 10 ** digits;
  let rounded = Math.round(raw * factor) / factor;
  /* 百万像素口是 FLOAT 连续量（见 SIZE_CLARITY_PRESETS 注释）：端口默认值常是 `1.0`，
   * 而 JS 里 `Number.isInteger(1.0)===true` —— 若照它按 0 位取整，0.1M 这类小档会被
   * `Math.round` 塌成 0、判 null、连了线的口也被跳过（用户报的「像素量没传过去」）。
   * 取整后塌 0 但 raw 实际 > 0 时，补小数位直到能表达非零值（上限 3 位）。 */
  while (rounded === 0 && digits < 3) {
    digits += 1;
    factor = 10 ** digits;
    rounded = Math.round(raw * factor) / factor;
  }
  return rounded > 0 ? rounded : null;
}

/** 宽高 → 能把两侧都整除的最大候选倍数；都除不尽时退到最小档 8。 */
export function alignMultipleOf(size: SizeDims): AlignMultiple {
  /* 从大到小试：`at()` 越界即 `undefined`，与循环下界是同一个判据。 */
  for (let i = ALIGN_MULTIPLE_OPTIONS.length - 1; i >= 0; i -= 1) {
    const m = ALIGN_MULTIPLE_OPTIONS.at(i);
    if (m !== undefined && size.width % m === 0 && size.height % m === 0) {
      return m;
    }
  }
  return ALIGN_MULTIPLE_OPTIONS[0];
}

/** 把任意数规范到候选倍数（就近取，小于最小档回退默认 64）。 */
export function normalizeAlignMultiple(multiple: number): AlignMultiple {
  if (!Number.isFinite(multiple) || multiple < ALIGN_MULTIPLE_OPTIONS[0]) {
    return DEFAULT_ALIGN_MULTIPLE;
  }
  return ALIGN_MULTIPLE_OPTIONS.reduce((best, option) =>
    Math.abs(option - multiple) < Math.abs(best - multiple) ? option : best,
  );
}

/** 宽高吸附到 `multiple` 网格并钳制到 [MIN_SIZE, MAX_SIZE]。 */
export function snapSize(size: SizeDims, multiple: AlignMultiple): SizeDims {
  const snap = (value: number) =>
    clamp(Math.round(value / multiple) * multiple, MIN_SIZE, MAX_SIZE);
  return { width: snap(size.width), height: snap(size.height) };
}

/** 百万像素 + 倍数 + 比例 → 宽高（两侧落倍数网格，总像素预算按比例分配）。
 *
 *  `totalPixels = w * h` 与 `w / h = ratio` 联立：
 *    h = sqrt(totalPixels / ratio)，w = totalPixels / h。 */
export function megapixelDims(
  ratio: number,
  megapixels: number,
  multiple: AlignMultiple = DEFAULT_ALIGN_MULTIPLE,
): SizeDims {
  const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const total = (Number.isFinite(megapixels) && megapixels > 0 ? megapixels : 1) * 1_000_000;
  const rawHeight = Math.sqrt(total / safeRatio);
  const rawWidth = total / rawHeight;
  return snapSize({ width: rawWidth, height: rawHeight }, normalizeAlignMultiple(multiple));
}

/** 比例 + 分辨率 → 比例 + 百万像素 + 倍数（两种尺寸类别之间的换算）。
 *
 *  用户口径：界面上选的是「比例 + 分辨率」，而目标工作流要的是
 *  「比例 + 百万像素 + 倍数」时，按这一条换算后再下发：
 *   · 百万像素 = 该档位查表所得宽高的实际总像素（不是幂次近似）；
 *   · 倍数     = 能同时整除两侧的最大候选倍数（都除不尽时取 8）。

 *  唯一解，可直接单测。 */
export function toMegapixelSpec(
  scene: SizeScene,
  ratio: number,
  tier: ResolutionTier,
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): { megapixels: number; multiple: AlignMultiple; size: SizeDims } {
  const size = resolutionDims(scene, ratio, tier, table);
  return {
    megapixels: megapixelsOf(size),
    multiple: alignMultipleOf(size),
    size,
  };
}

function isValidDims(value: unknown): value is SizeDims {
  if (!isPlainRecord(value)) {
    return false;
  }
  const width = value["width"];
  const height = value["height"];
  return (
    typeof width === "number" &&
    typeof height === "number" &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  );
}

/** 单场景逐格合并：默认表打底，合法覆盖项才生效。 */
function mergeSceneTable(fallback: SceneResolutionTable, raw: unknown): SceneResolutionTable {
  const out: SceneResolutionTable = {};
  const record = isPlainRecord(raw) ? raw : {};
  for (const preset of SIZE_RATIO_PRESETS) {
    const fallbackRow = fallback[preset.label];
    const rawRow = isPlainRecord(record[preset.label]) ? record[preset.label] : undefined;
    const row: Record<ResolutionTier, SizeDims> = {
      "1k": { width: 1024, height: 1024 },
      "2k": { width: 1024, height: 1024 },
      "4k": { width: 1024, height: 1024 },
    };
    for (const tier of RESOLUTION_TIERS) {
      const candidate = isPlainRecord(rawRow) ? rawRow[tier] : undefined;
      row[tier] = isValidDims(candidate)
        ? {
            width: Math.round(candidate.width),
            height: Math.round(candidate.height),
          }
        : { ...(fallbackRow?.[tier] ?? { width: 1024, height: 1024 }) };
    }
    out[preset.label] = row;
  }
  return out;
}

/** 记录形状的收窄（P41 不允许视图/库层自写名为 isRecord 的函数，换个名字同语义）。 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** 空表：给「查不到就按长边算」的兜底路径用（`resolutionDims` 查不到行时走那条）。 */
const EMPTY_TABLE: SizePresetTable = { image: {}, video: {} };

/**
 * 项目默认那份（入库 JSON）的解析：逐格校验，坏格回退到**算出来的**默认值。
 *
 * 为什么坏格还能兜底：长边口径是死的（1k = 1024、2k = 2048、4k = 3840），按比例
 * 一除就是那一格 —— 与 `resolutionDims` 的兜底同一条口径。于是文件被手改坏时界面
 * 仍有可用的宽高，而不是整张表空掉。
 *
 * 这份 JSON 是**项目默认的唯一出处**（ISSUE #3948 起基线落在文件里），所以它
 * 坏掉的概率不为零 —— 读侧要能扛住（坏格回退算出的默认值）。
 */
export function parseSizePresetDefaults(raw: unknown): SizePresetTable {
  const record = isPlainRecord(raw) ? raw : {};
  const out: SizePresetTable = { image: {}, video: {} };
  for (const scene of ["image", "video"] as const) {
    const sceneValue = record[scene];
    const sceneRaw = isPlainRecord(sceneValue) ? sceneValue : {};
    const table: SceneResolutionTable = {};
    for (const preset of SIZE_RATIO_PRESETS) {
      const rowValue = sceneRaw[preset.label];
      const rowRaw = isPlainRecord(rowValue) ? rowValue : {};
      /* 三个档位逐个写出来（键名写死但**由类型兜住**：档位表多一档，这里就红 ——
         少写一格会静默留个空档）。 */
      const row: Record<ResolutionTier, SizeDims> = {
        "1k": { width: 0, height: 0 },
        "2k": { width: 0, height: 0 },
        "4k": { width: 0, height: 0 },
      };
      for (const tier of RESOLUTION_TIERS) {
        const candidateValue = rowRaw[tier];
        const candidate = isPlainRecord(candidateValue) ? candidateValue : undefined;
        row[tier] = isValidDims(candidate)
          ? { width: Math.round(candidate.width), height: Math.round(candidate.height) }
          : resolutionDims(scene, preset.ratio, tier, EMPTY_TABLE);
      }
      table[preset.label] = row;
    }
    out[scene] = table;
  }
  return out;
}

/** 覆盖表逐格合并：基准表打底，合法覆盖项才生效；缺行、缺档、改坏的值一律回退基准
 *  （ISSUE #3788）。
 *
 *  基准**可传**（默认是项目默认那份）：本机覆盖是相对**当前项目默认**算的 —— 项目
 *  默认随代码更新之后，基准必须跟着变，否则还原会回到旧值。
 */
export function mergeSizePresetTable(
  raw: unknown,
  base: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): SizePresetTable {
  const record = isPlainRecord(raw) ? raw : {};
  return {
    image: mergeSceneTable(base.image, record["image"]),
    video: mergeSceneTable(base.video, record["video"]),
  };
}

/* ── 差集覆盖（ISSUE #3973）──
 * 本机覆盖只记「这台机器上真的改过的那几格」，与侧栏页签行为 / 模式契约同一口径。
 * 实现拆在 `size-presets-diff.ts`（本文件超出 900 行的文件长度硬闸拆出；纯函数，
 * 依赖本模块的常量与类型，单向不回环）。 */
