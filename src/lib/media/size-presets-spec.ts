/* ── 尺寸表达 `SizeSpec`（`size-presets` 的拆分件）──
 *
 * 尺寸只用两种等价形式表达，别处不许再发明第三种（尤其不许再传 "WxH" 字符串当
 * **输入**）：
 *   · 比例 + 分辨率          —— `clarity` 给 1k / 2k / 4k，宽高查场景表；
 *   · 比例 + 百万像素 + 倍数  —— `clarity` 给 1M / 2M / 4M，`multiple` 给倍数。
 *
 * 目标要是「宽 + 高」时，用 `sizeSpecDims` 由上面任一种**算**出来（派生值，不是
 * 第二种表达）。本份装这条表达自身的规范化、派生与边界翻译。
 */

import {
  DEFAULT_ALIGN_MULTIPLE,
  DEFAULT_SIZE_PRESET_TABLE,
  SIZE_RATIO_PRESETS,
  alignMultipleOf,
  longEdgeOf,
  megapixelDims,
  megapixelsOf,
  type SizePresetTable,
  nearestRatioPreset,
  normalizeAlignMultiple,
  ratioOfLabel,
  resolutionDims,
  shortRatio,
  type AlignMultiple,
  type SizeDims,
  type SizeScene,
} from "./size-presets-core";
import {
  RESOLUTION_TIERS,
  SIZE_CLARITY_PRESETS,
  clarityKindOfLabel,
  clarityPresetOfLabel,
  isClarityLabel,
  megapixelTierOfLabel,
  resolutionTierOfLabel,
} from "./size-presets-clarity";
import type { ClarityKind, ResolutionTier } from "./size-presets-clarity";

/* ══ 尺寸表达（全项目唯一口径）═════════════════════════════════════════
 *
 * 尺寸只用这两种等价形式表达，别处不许再发明第三种（尤其不许再传 "WxH"
 * 字符串当**输入** —— 那串东西反解回比例会落在两个预设之间，用户表现为
 * 「选了 1k 却算出个怪尺寸」）：
 *   · 比例 + 分辨率          —— `clarity` 给 1k / 2k / 4k，宽高查场景表；
 *   · 比例 + 百万像素 + 倍数  —— `clarity` 给 1M / 2M / 4M，`multiple` 给倍数。
 * 目标要是「宽 + 高」时，用 `sizeSpecDims` 由上面任一种**算**出来（派生值，
 * 不是第二种表达）。 */

export type SizeSpec = {
  /** 清晰度标签：档位表里的（`SIZE_CLARITY_PRESETS[].label`，如 "1k" / "2M"），
   *  或**任意百万像素值**（如 `"2.5M"` —— 界面上的步进器写出来的就是它：
   *  百万像素在端口上是 FLOAT，1M/2M/4M 只是常用档位，不是值域边界）。 */
  clarity: string;
  /** 百万像素档的宽高对齐倍数；分辨率档不读它（宽高由场景表给定）。 */
  multiple: AlignMultiple;
  /** 比例预设 label（`SIZE_RATIO_PRESETS[].label`，如 "16:9 横屏" / "3:4"）。 */
  ratio: string;
};

/** 默认尺寸：竖屏 1k（3:4，图片场景表 → 768×1024）。 */
export const DEFAULT_SIZE_SPEC: SizeSpec = {
  ratio: "3:4",
  clarity: "1k",
  multiple: DEFAULT_ALIGN_MULTIPLE,
};

/** 容错：把任意（老草稿 / 外部 JSON / 短比例标签）收窄成合法 `SizeSpec`。
 *
 *  比例接受预设 label（"16:9 横屏"）与**短标签**（"16:9"）两种写法 —— 外部调用
 *  方（MCP / 接口）按直觉给的是短标签，落到最接近的预设行即可；缺项与识别不出的
 *  值回退默认。 */
export function normalizeSizeSpec(
  raw: { clarity?: unknown; multiple?: unknown; ratio?: unknown } | null | undefined,
): SizeSpec {
  const ratioLabel = normalizeRatioLabel(raw?.ratio);
  const clarityLabel =
    typeof raw?.clarity === "string" && isClarityLabel(raw.clarity)
      ? raw.clarity
      : DEFAULT_SIZE_SPEC.clarity;
  const multiple =
    typeof raw?.multiple === "number"
      ? normalizeAlignMultiple(raw.multiple)
      : DEFAULT_SIZE_SPEC.multiple;
  return { ratio: ratioLabel, clarity: clarityLabel, multiple };
}

/** 比例写法 → 预设 label：预设 label 原样、短标签（"16:9"）落到最接近的预设行、
 *  识别不出回退默认。 */
export function normalizeRatioLabel(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    return DEFAULT_SIZE_SPEC.ratio;
  }
  const text = raw.trim();
  const exact = SIZE_RATIO_PRESETS.find((preset) => preset.label === text);
  if (exact) {
    return exact.label;
  }
  const ratio = parseRatioFromText(text);
  if (ratio === null) {
    return DEFAULT_SIZE_SPEC.ratio;
  }
  const preset = nearestRatioPreset(ratio);
  /* 差得太远（如 "42:1"）不硬掰到标准比例 —— 回退默认，让调用方给个像样的比例；
   * 邻近的写法（"2.39:1" → 21:9、"1.85:1" → 16:9）则照常吸附。 */
  return Math.abs(preset.ratio - ratio) / ratio <= 0.25 ? preset.label : DEFAULT_SIZE_SPEC.ratio;
}

/** 该尺寸表达属于哪个子类。 */
export function sizeSpecKind(spec: SizeSpec): ClarityKind {
  return clarityKindOfLabel(spec.clarity);
}

/** 比例 label → 比值。 */
export function sizeSpecRatio(spec: SizeSpec): number {
  return ratioOfLabel(spec.ratio);
}

/** 比例短标签（"16:9 横屏" → "16:9"）—— 与工作流 `aspect_ratio` 的候选值同形。 */
export function sizeSpecAspect(spec: SizeSpec): string {
  return shortRatio(spec.ratio);
}

/** 尺寸表达 → 宽高（两种类别都收敛到这里算）。 */
export function sizeSpecDims(
  spec: SizeSpec,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): SizeDims {
  const ratio = sizeSpecRatio(spec);
  const tier = resolutionTierOfLabel(spec.clarity);
  if (tier) {
    return resolutionDims(scene, ratio, tier, table);
  }
  return megapixelDims(
    ratio,
    megapixelTierOfLabel(spec.clarity) ?? 1,
    normalizeAlignMultiple(spec.multiple),
  );
}

/** 尺寸表达 → "宽x高"。**只**给仍只认 WxH 的老接口（远端 API 通道）与
 *  远端接口用；工作流库的工作流不吃字符串。 */
export function sizeSpecToWxH(
  spec: SizeSpec,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): string {
  const { width, height } = sizeSpecDims(spec, scene, table);
  return `${width}x${height}`;
}

/** 尺寸表达 → 总像素量（单位：百万像素）。
 *
 *  分辨率档按**该档宽高的实际总像素**给（不是幂次近似）—— 目标工作流要的是
 *  「比例 + 百万像素 + 倍数」时，只有实际值才能让它算出同一组宽高。 */
export function sizeSpecMegapixels(
  spec: SizeSpec,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): number {
  const preset = clarityPresetOfLabel(spec.clarity);
  if (preset.kind === "resolution") {
    return megapixelsOf(sizeSpecDims(spec, scene, table));
  }
  return preset.megapixels ?? 1;
}

/** 尺寸表达 → 宽高对齐倍数（分辨率档取能整除该档两侧的最大候选）。 */
export function sizeSpecMultiple(
  spec: SizeSpec,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): AlignMultiple {
  if (sizeSpecKind(spec) === "resolution") {
    return alignMultipleOf(sizeSpecDims(spec, scene, table));
  }
  return normalizeAlignMultiple(spec.multiple);
}

/** 尺寸表达 → 远端通道认的「比例 + 百万像素（+ 分辨率档）+ 倍数」。
 *
 *  只认这个形状的是 OpenAI 兼容图像的通道（`aspect_ratio` / `megapixels` /
 *  `multiple` 三个字段名），与只认 `"WxH"` 的老接口是两套口径，同源在这里
 *  算 —— 两边各拼一次就会漂移（比例取短标签、百万像素取实际总像素还是幂次
 *  近似，任一处不同就是「设置页显示 A、请求发的是 B」）。
 *  `resolution`（ISSUE #3622）：选「分辨率」表达时带档位名（"1k"/"2k"/"4k"），
 *  让原生认档位的接口直接映射；百万像素档为 undefined（它没有档位概念）。 */
export function sizeSpecToRelay(
  spec: SizeSpec,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): { aspectRatio: string; megapixels: string; multiple: AlignMultiple; resolution?: string } {
  return {
    aspectRatio: sizeSpecAspect(spec),
    megapixels: String(sizeSpecMegapixels(spec, scene, table)),
    multiple: sizeSpecMultiple(spec, scene, table),
    ...(resolutionTierOfLabel(spec.clarity) === null ? {} : { resolution: spec.clarity }),
  };
}

/** 分辨率档的长边像素；百万像素档没有这个概念，返回 undefined。 */
export function sizeSpecLongEdge(
  spec: SizeSpec,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): number | undefined {
  if (sizeSpecKind(spec) !== "resolution") {
    return undefined;
  }
  return longEdgeOf(sizeSpecDims(spec, scene, table));
}

/** 生成按钮旁的紧凑摘要（"3:4 / 1k"，百万像素档追加倍数 "16:9 / 2M / 64"）。
 *  刻意不带折算出来的 WxH：那是个会误导的近似值，也让两处显示不一致。 */
export function sizeSpecSummary(spec: SizeSpec): string {
  const base = `${sizeSpecAspect(spec)} / ${spec.clarity}`;
  return sizeSpecKind(spec) === "megapixel"
    ? `${base} / ${normalizeAlignMultiple(spec.multiple)}`
    : base;
}

/** 宽高 → 最接近的清晰度档 label（反解：历史数据 / 旧字段回读时用）。 */
export function clarityLabelOfDims(
  width: number,
  height: number,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): string {
  if (!(width > 0) || !(height > 0)) {
    return DEFAULT_SIZE_SPEC.clarity;
  }
  const ratio = width / height;
  let best = SIZE_CLARITY_PRESETS[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const preset of SIZE_CLARITY_PRESETS) {
    const dims = preset.tier
      ? resolutionDims(scene, ratio, preset.tier, table)
      : megapixelDims(ratio, preset.megapixels ?? 1, DEFAULT_ALIGN_MULTIPLE);
    const dist = Math.abs(dims.width - width) + Math.abs(dims.height - height);
    if (dist < bestDist) {
      best = preset;
      bestDist = dist;
    }
  }
  return best.label;
}

/** 宽高 → 尺寸表达（比例取最接近的预设行，倍数取能整除两侧的最大候选）。 */
export function sizeSpecFromDims(
  width: number,
  height: number,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): SizeSpec {
  if (!(width > 0) || !(height > 0)) {
    return { ...DEFAULT_SIZE_SPEC };
  }
  return {
    ratio: nearestRatioPreset(width / height).label,
    clarity: clarityLabelOfDims(width, height, scene, table),
    multiple: alignMultipleOf({ width, height }),
  };
}

/** 解析 "832x1216" → 宽高；无法识别返回 null。 */
export function parseSizeText(text: unknown): SizeDims | null {
  if (typeof text !== "string" || !text.trim()) {
    return null;
  }
  const match = /^(?<width>\d+)\s*[xX×]\s*(?<height>\d+)$/.exec(text.trim());
  if (!match) {
    return null;
  }
  const width = Number(match.groups?.["width"]);
  const height = Number(match.groups?.["height"]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
}

/** 旧数据（"832x1216" 这类 WxH 字符串 / 草稿 JSON）→ 尺寸表达；识别不出回退默认。
 *
 *  只服务**读旧值**：尺寸的新写法就是 `SizeSpec`，不再有字符串表达。 */
export function sizeSpecFromText(
  raw: unknown,
  scene: SizeScene = "image",
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): SizeSpec {
  const dims = parseSizeText(raw);
  if (!dims) {
    return { ...DEFAULT_SIZE_SPEC };
  }
  return sizeSpecFromDims(dims.width, dims.height, scene, table);
}

/** 容错入口：尺寸表达的任意历史写法 → 合法 `SizeSpec`。
 *
 *  读**旧数据**一律走这里：localStorage 里的画布节点、数据库文本列存的
 *  `"1280x720"`、老请求体里的 `size` 字段 —— 新版一律写 `SizeSpec`，识别不出的
 *  值（含 `undefined` / 脏 JSON）回退默认，不抛错。 */
export function toSizeSpec(raw: unknown): SizeSpec {
  if (typeof raw === "string") {
    /* 成片 text 列存的是 JSON.stringify(sizeSpec)，不是旧式 "1280x720"（#5136）。 */
    if (raw.trim().startsWith("{")) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          return normalizeSizeSpec(parsed);
        }
      } catch {
        /* catch-ignore: 非法 JSON 落回宽高文本解析。 */
      }
    }
    return sizeSpecFromText(raw);
  }
  if (raw !== null && raw !== undefined && typeof raw === "object") {
    return normalizeSizeSpec(raw);
  }
  return { ...DEFAULT_SIZE_SPEC };
}

/** 宽高 → 某个 `aspect_ratio` 端口该写的候选值（工坊 / 画布派值用）。
 *
 *  这类端口是 COMBO，写进去的值必须逐字命中它的 `options`（如 `"16:9 (Widescreen)"`），
 *  否则 ComfyUI 静默回落到第一个选项。因此：`options` 里有同比例的项就用它；
 *  没有 `options`（IO 未富化）时按本模块的标准短标签给；相对差超过 2% 的面积
 *  不算命中（如 1000x999 不该被写成 "16:9"）。 */
export function aspectLabelForDims(
  width: number,
  height: number,
  options?: ReadonlyArray<string>,
): string | null {
  if (!(width > 0) || !(height > 0)) {
    return null;
  }
  const target = width / height;
  const ranked = [...SIZE_RATIO_PRESETS].sort(
    (a, b) => Math.abs(a.ratio - target) - Math.abs(b.ratio - target),
  );
  for (const preset of ranked) {
    if (Math.abs(preset.ratio - target) / target > 0.02) {
      continue;
    }
    const label = shortRatio(preset.label);
    if (!options || options.length === 0) {
      return label;
    }
    const hit = options.find((option) => {
      if (option === label) {
        return true;
      }
      const optionRatio = parseRatioFromText(option);
      return optionRatio !== null && Math.abs(optionRatio - preset.ratio) / preset.ratio < 0.02;
    });
    if (hit !== undefined) {
      return hit;
    }
  }
  return null;
}

/** 从自由文本里解出宽高比（`"16:9 (Widescreen)"` → 16/9）；解不出返回 null。 */
export function parseRatioFromText(text: string): number | null {
  const match = /(?<width>\d+(?:\.\d+)?)\s*[:x×]\s*(?<height>\d+(?:\.\d+)?)/.exec(text);
  if (!match) {
    return null;
  }
  const w = Number(match.groups?.["width"]);
  const h = Number(match.groups?.["height"]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return null;
  }
  return w / h;
}

/** 某场景的表相对默认值是否被改过（配置界面据此显示「已改」与恢复入口）。
 *
 *  基准**可传**（默认是项目默认那份）：项目默认随代码更新之后，「已改」的判据
 *  要跟着那份新基线走，否则界面会把没改过的格子也标成已改。
 */
export function sceneIsModified(
  scene: SizeScene,
  table: SizePresetTable,
  base: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): boolean {
  const current = table[scene];
  const fallback = base[scene];
  for (const preset of SIZE_RATIO_PRESETS) {
    for (const tier of RESOLUTION_TIERS) {
      const a = current[preset.label]?.[tier];
      const b = fallback[preset.label]?.[tier];
      if (!a || !b) {
        return true;
      }
      if (a.width !== b.width || a.height !== b.height) {
        return true;
      }
    }
  }
  return false;
}

/** 由宽高反解最接近的分辨率档（含场景），识别不出时返回 null。 */
export function resolutionTierOf(
  scene: SizeScene,
  width: number,
  height: number,
  table: SizePresetTable = DEFAULT_SIZE_PRESET_TABLE,
): ResolutionTier | null {
  if (!(width > 0) || !(height > 0)) {
    return null;
  }
  /* 同 `resolutionDims`：表可由用户编辑，缺场景键是运行期事实。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 用户可编辑的表可能缺场景键
  const row = table[scene]?.[nearestRatioPreset(width / height).label];
  if (!row) {
    return null;
  }
  let best: ResolutionTier | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const tier of RESOLUTION_TIERS) {
    const hit = row[tier];
    const dist = Math.abs(hit.width - width) + Math.abs(hit.height - height);
    if (dist < bestDist) {
      best = tier;
      bestDist = dist;
    }
  }
  return best;
}

/* ── 校验与逐格合并（ISSUE #3788：覆盖表落应用数据文件，读取侧逐格回退默认）──
 * 纯函数、无 IO：客户端 store 与服务端存储模块共用同一份判据。 */

/** 单格宽高是否合法（正整数且在常识范围内；非法值逐格回退默认）。 */
