/**
 * `size-presets-clarity.ts` —— 尺寸口径里**「清晰度档目录」**那一段（文件长度硬闸拆出来的）。
 *
 * 项目里的尺寸只用两种等价形式表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数），
 * 两种都靠「清晰度」这一个字段选档：`1k` / `2k` / `4k` 查场景表，`1M` / `2M` / `4M`
 * 给总像素预算。本模块出**档位目录**与**标签 ⇄ 数值**的往返，换算与归一化在
 * `size-presets.ts`（那一份 re-export 本模块的全部出口）。
 *
 * 本模块无 React、无副作用（规范 17 §17.2 第①层），可直接单测。
 */

/** 分辨率档位（长边口径）。 */
/* SAFETY: 类型断言已复核 */
export const RESOLUTION_TIERS = ["1k", "2k", "4k"] as const;
export type ResolutionTier = (typeof RESOLUTION_TIERS)[number];

/** 百万像素档位（总像素，单位 M）。 */
/* SAFETY: 类型断言已复核 */
export const MEGAPIXEL_TIERS = [1, 2, 4] as const;
export type MegapixelTier = (typeof MEGAPIXEL_TIERS)[number];

/* ══ 清晰度档目录 ══════════════════════════════════════════════════════
 *
 * 「像素」大类下的两个子类：分辨率（1k / 2k / 4k，查场景表）与百万像素
 * （1M / 2M / 4M，总像素预算）。两边的**档位表**都在本模块，界面（studio 的
 * 选择器 / 工坊的尺寸选择器）只读这份目录，不许各自再写一份字面量。
 *
 * 从 `size-presets.ts` 抽出来的一份（文件长度硬闸，900 行）：那一份已经是全项目
 * 尺寸口径的主表，档位目录只是它的一个目录面 —— 机制层（换算 / 归一化）留在
 * 那边，目录与标签解析在这一份。`size-presets.ts` 原样 re-export，调用点不必改。 */

export type ClarityKind = "resolution" | "megapixel";

export type SizeClarityPreset = {
  kind: ClarityKind;
  /** 显示名（"1k" / "2M"），也是 `SizeSpec.clarity` 的取值。 */
  label: string;
  /** 百万像素档：总像素档位（1 = 1M）。 */
  megapixels?: number;
  /** 分辨率档：档位名。 */
  tier?: ResolutionTier;
};

/** 清晰度档位目录。类型是非空数组，与 `size-presets.ts` 里的比例档目录同一形态
 *  （那里是 `SIZE_RATIO_PRESETS`）——首项即默认档，调用点不必再补 `!`。
 *  这里刻意不写 `{@link}`：符号在父模块，本子模块反向 import 它只为注释取链接会造出
 *  模块环，而 typedoc 也解析不到（正是每日档那条 warning 的成因，ISSUE #6542）。 */
export const SIZE_CLARITY_PRESETS: [SizeClarityPreset, ...Array<SizeClarityPreset>] = [
  {
    kind: "resolution",
    label: RESOLUTION_TIERS[0],
    tier: RESOLUTION_TIERS[0],
  },
  ...RESOLUTION_TIERS.slice(1).map((tier) => ({
    /* SAFETY: 类型断言已复核 */
    kind: "resolution" as const,
    label: tier,
    tier,
  })),
  ...MEGAPIXEL_TIERS.map((tier) => ({
    /* SAFETY: 类型断言已复核 */
    kind: "megapixel" as const,
    label: `${tier}M`,
    megapixels: tier,
  })),
];

/** 两个子类在界面上的显示名（分组标题用同一份，避免两处漂移）。 */
export const CLARITY_SUBGROUP_LABELS: Record<ClarityKind, string> = {
  resolution: "分辨率",
  megapixel: "百万像素",
};

/** 自由百万像素标签解析（`"2.5M"` → 2.5）。
 *
 *  为什么要它：百万像素在端口上本来就是 **FLOAT**（连续量），1M / 2M / 4M 只是
 *  常用档位 —— 界面上的步进器与外部 JSON 都能给出 2.5 这样的值。解析不出返回
 *  null（`"1k"` / `""` / 乱串），由调用方决定怎么回退。 */
export function parseMegapixelLabel(label: string): number | null {
  const match = /^(?<value>\d+(?:\.\d+)?)\s*M$/i.exec(label.trim());
  if (!match) {
    return null;
  }
  const value = Number(match.groups?.["value"]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** 是不是一个合法清晰度标签：档位表里有（1k / 2M），或是自由百万像素值（2.5M）。 */
export function isClarityLabel(label: string): boolean {
  return (
    SIZE_CLARITY_PRESETS.some((preset) => preset.label === label) ||
    parseMegapixelLabel(label) !== null
  );
}

/** 数值 → 百万像素标签（2.5 → `"2.5M"`、1 → `"1M"`）。
 *
 *  与 `parseMegapixelLabel` **互逆**：界面（步进器）写出去的 label 必须能被它读
 *  回来，否则用户填的值会随一次归一化变成别的数。保留两位小数 —— 够表达
 *  0.25M 这一档的微调，也让 `"2.25M"` 这类值往返稳定。 */
export function megapixelLabel(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 1;
  return `${Math.round(safe * 100) / 100}M`;
}

/** 清晰度档 label → 预设；未知 label 回退第一档（1k）。
 *
 *  **自由百万像素值（`"2.5M"`）也要认**：它不在档位表里，但它是界面写出来的
 *  合法表达 —— 按「百万像素」类构造一个 preset 返回。不认它的代价是它悄悄
 *  变回 1M（下面每个读 `megapixels` 的地方都会拿到 1，用户填的 2.5 一路失真，
 *  而界面上还显示着 2.5M）。 */
export function clarityPresetOfLabel(label: string): SizeClarityPreset {
  const known = SIZE_CLARITY_PRESETS.find((preset) => preset.label === label);
  if (known) {
    return known;
  }
  const free = parseMegapixelLabel(label);
  return free === null ? SIZE_CLARITY_PRESETS[0] : { kind: "megapixel", label, megapixels: free };
}

/** 清晰度档 label 属于哪个子类（未知按分辨率处理）。 */
export function clarityKindOfLabel(label: string): ClarityKind {
  return clarityPresetOfLabel(label).kind;
}

/** 分辨率档 label（"1k"）→ 档位；不是分辨率档返回 null。 */
export function resolutionTierOfLabel(label: string): ResolutionTier | null {
  const preset = SIZE_CLARITY_PRESETS.find((item) => item.label === label);
  return preset?.tier ?? null;
}

/** 百万像素 label（`"2M"` / `"2.5M"`）→ 数值（2 / 2.5）；不是百万像素返回 null。 */
export function megapixelTierOfLabel(label: string): number | null {
  const preset = SIZE_CLARITY_PRESETS.find((item) => item.label === label);
  if (preset) {
    return preset.megapixels ?? null;
  }
  return parseMegapixelLabel(label);
}
