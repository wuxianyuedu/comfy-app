"use client";

/* 宽高比 + 百万像素 (+ 倍数) 控件的状态与派生：比例 / 像素 / 倍数候选项、当前命中项、
 * 写回动作与尺寸提示。视图只消费这里返回的值。 */

import { useCallback, useMemo, useState } from "react";

import {
  ALIGN_MULTIPLE_OPTIONS,
  SIZE_SCENE_LABELS,
  megapixelLabel,
  resolutionDims,
  sceneFromMode,
  type AlignMultiple,
  type SizeDims,
} from "~/lib/media/size-presets";
import {
  ASPECT_RATIO_LABEL_PRESETS,
  DEFAULT_ALIGN_MULTIPLE,
  DEFAULT_DIM_RATIO_PRESET,
  normalizeAlignMultiple,
  parseRatioFromLabel,
  resolutionTierOfLabel,
  type EnrichedWidget,
} from "../../workflow/workflow-io";
import { shortRatioLabel } from "~/components/ui/segment-popover";
import { buildClarityOptions } from "../AspectMegapixelControlParts";
import type { AspectMegaGroup } from "../DimensionControlParts";
import { useSizePresetTable } from "./use-size-preset-table";

export type AspectOption = { label: string; ratio: number; value: string };
export type MultipleOption = { label: string; value: number };
export type ClarityOption = {
  label: string;
  megapixels: number;
  multiple: AlignMultiple;
  subgroup: string;
};

/** 比例段候选：优先用工作流自己的 options，否则给内置预设表；未知标签按
 *  「宽:高」解析比例，解析不出按 1:1（只影响图标的形状，不影响写回的值）。 */
function buildAspectOptions(options: Array<string> | undefined): Array<AspectOption> {
  const source =
    Array.isArray(options) && options.length > 0
      ? options
      : ASPECT_RATIO_LABEL_PRESETS.map((preset) => preset.value);
  return source.map((value) => {
    const known = ASPECT_RATIO_LABEL_PRESETS.find((preset) => preset.value === value);
    if (known) {
      return { value, label: known.label, ratio: known.ratio };
    }
    const ratio = parseRatioFromLabel(value);
    return { value, label: shortRatioLabel(value), ratio: ratio ?? 1 };
  });
}

/** 倍数段候选：优先工作流自己的 options，否则 8/16/32/64；当前值不在候选里
 *  时动态补上并排序（自由倍数也要在列表里可见、可再次选中）。 */
function buildMultipleOptions(input: {
  currentMultiple: AlignMultiple;
  multiple: EnrichedWidget | undefined;
}): Array<MultipleOption> {
  const { multiple, currentMultiple } = input;
  const source =
    multiple && Array.isArray(multiple.options) && multiple.options.length > 0
      ? multiple.options
      : ALIGN_MULTIPLE_OPTIONS.map((option) => String(option));
  const parsed = source.map((item) => Number(item)).filter((n) => Number.isFinite(n) && n > 0);
  if (multiple && !parsed.some((n) => n === currentMultiple)) {
    parsed.push(currentMultiple);
    parsed.sort((a, b) => a - b);
  }
  return parsed.map((n) => ({ value: n, label: String(n) }));
}

export function useAspectMegapixelState({
  group,
  mode,
  setMany,
  values,
}: {
  group: AspectMegaGroup;
  mode?: string | null | undefined;
  setMany: (patch: Record<string, unknown>) => void;
  values: Record<string, unknown>;
}) {
  const { aspect, megapixels, multiple } = group;

  const scene = sceneFromMode(mode);
  const { table } = useSizePresetTable();
  const [tableOpen, setTableOpen] = useState(false);

  const rawAspect = values[aspect.ioKey];
  /* 只有基本类型才安全 stringify —— 对象值会渲染成
   *"[object Object]" 并破坏下面的预设反检测。 */
  const currentAspect =
    typeof rawAspect === "string"
      ? rawAspect
      : typeof rawAspect === "number"
        ? String(rawAspect)
        : "";
  const currentMp = Number(values[megapixels.ioKey] ?? megapixels.defaultValue ?? 1) || 1;

  /** 候选章：节点自己的 COMBO 选项（可用时）。 */
  const aspectOptions = useMemo(() => buildAspectOptions(aspect.options), [aspect.options]);

  /** 反检测活跃章，好让手打的值也能高亮。 */
  const activeAspect = useMemo<AspectOption | null>(() => {
    const exact = aspectOptions.find((option) => option.value === currentAspect);
    if (exact) {
      return exact;
    }
    const ratio = parseRatioFromLabel(currentAspect);
    if (ratio === null) {
      return null;
    }
    /* 候选可能为空（上游没给 COMBO 选项）—— 先取首项，缺席就当作没匹配。 */
    const [firstOption] = aspectOptions;
    if (!firstOption) {
      return null;
    }
    return aspectOptions.reduce(
      (best, option) =>
        Math.abs(option.ratio - ratio) < Math.abs(best.ratio - ratio) ? option : best,
      firstOption,
    );
  }, [aspectOptions, currentAspect]);

  /** 当前比例（用于把「分辨率」档换算成宽高 → 百万像素）。 */
  const activeRatio = useMemo(
    () =>
      activeAspect?.ratio ?? parseRatioFromLabel(currentAspect) ?? DEFAULT_DIM_RATIO_PRESET.ratio,
    [activeAspect, currentAspect],
  );

  /** 写回`aspect_ratio` 时用的值：选中的 → 节点当前值 → 第一个预设。
   *
   * 三个写入口（比例 / 像素 / 倍数 / 自定义百万像素）都要它，各写一遍会分叉
   * （任一处漏了末级兜底，用户没选过比例时就会被写成空串，节点静默清空）。 */
  const aspectValue = useMemo(
    () => activeAspect?.value ?? currentAspect,
    [activeAspect, currentAspect],
  );

  /* ── 倍数段：像素倍数（对齐网格），跟比例 / 像素并列写进同一个 popover ──
   * 语义是「宽高像素取该值的倍数」（如 8 → 尺寸是 8 的倍数），不是缩放
   * 系数。候选项优先用工作流自己的 options，否则给 8/16/32/64
   * （与尺寸表配置里的倍数候选同一份）。当前值不在候选里时动态补上。 */
  const currentMultiple = useMemo(() => {
    if (!multiple) {
      return DEFAULT_ALIGN_MULTIPLE;
    }
    const raw = values[multiple.ioKey];
    const n = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(n) && n > 0
      ? normalizeAlignMultiple(n)
      : typeof multiple.defaultValue === "number" && multiple.defaultValue > 0
        ? normalizeAlignMultiple(multiple.defaultValue)
        : DEFAULT_ALIGN_MULTIPLE;
  }, [multiple, values]);

  const clarityOptions = useMemo(
    () => buildClarityOptions({ scene, activeRatio, table, currentMultiple }),
    [scene, activeRatio, table, currentMultiple],
  );

  /* 档位判定必须精确命中（容差 0.01）：自由值（2.5M，步进器填的）不能被「最近的
   *  档位」吸走名字（16:9 的 2k 换算为 2.359M，比 2M 更近），命不中即按自由值显示。 */
  const mpLabel = useMemo(() => {
    const exact = clarityOptions.find((option) => Math.abs(option.megapixels - currentMp) < 0.01);
    return exact?.label ?? megapixelLabel(currentMp);
  }, [clarityOptions, currentMp]);

  const multipleOptions = useMemo(
    () => buildMultipleOptions({ multiple, currentMultiple }),
    [multiple, currentMultiple],
  );

  const multipleLabel = useMemo(() => String(currentMultiple), [currentMultiple]);

  /* 用户只改百万像素数时，保留工作流自己的写法 ——
   * 往一个把选项写成别的拼法的节点里写预设串
   * 会静默清空该针脚。 */
  const apply = useCallback(
    (nextAspect: string, nextMp: number, nextMultiple?: number) => {
      setMany({
        [aspect.ioKey]: nextAspect,
        [megapixels.ioKey]: nextMp,
        ...(multiple && nextMultiple !== undefined ? { [multiple.ioKey]: nextMultiple } : {}),
      });
    },
    [aspect.ioKey, megapixels.ioKey, multiple, setMany],
  );

  /** 分辨率档的宽高提示（把「1k」这类档位在弹层里说明成具体像素）。 */
  const resolutionHint = useMemo(() => {
    const dims = resolutionDims(scene, activeRatio, "2k", table);
    return `1k/2k/4k 按${SIZE_SCENE_LABELS[scene]}场景的尺寸表取宽高（2k = ${dims.width}×${dims.height}）`;
  }, [scene, activeRatio, table]);

  /** 显示用：当前档位按比例换算出的宽高（百万像素档也一并算出，便于用户核对）。 */
  const currentDims = useMemo((): SizeDims | null => {
    const tier = resolutionTierOfLabel(mpLabel);
    if (tier) {
      return resolutionDims(scene, activeRatio, tier, table);
    }
    return null;
  }, [mpLabel, scene, activeRatio, table]);

  return {
    activeAspect,
    aspectOptions,
    aspectValue,
    clarityOptions,
    currentDims,
    currentMp,
    currentMultiple,
    mpLabel,
    multipleLabel,
    multipleOptions,
    resolutionHint,
    scene,
    setTableOpen,
    table,
    tableOpen,
    apply,
  };
}
