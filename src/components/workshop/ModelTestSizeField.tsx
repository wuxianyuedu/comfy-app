"use client";

// 测试模型页的尺寸字段（从 ModelTestView 拆出以满足文件长度阈值）：与工作流库
// **同一个** ShotSizePicker。比例 / 像素（分辨率 · 百万像素）/ 倍数一段不缺，
// 倍数段只在选中百万像素档时出现；换算走 model-test-config → size-presets 纯函数。
// 尺寸来源已声明（模式契约 / 工作流级 paramMap）时改为只读展示那张来源图的真实像素，
// 不渲染尺寸选择器。

import { useEffect, useState } from "react";

import { readNaturalSize } from "~/lib/media/natural-size";
import { sceneFromMode } from "~/lib/media/size-presets";
import {
  sizeSourceDimsSuffix,
  sizeSourcePendingHint,
  type SizeSource,
} from "~/lib/workflow/workflow-size-source";
import { ShotSizePicker } from "~/components/workshop/ShotSizePicker";
import type { ModelTestValues } from "./model-test-config";
import { sizeSpecToValues, sizeValuesToSpec } from "./model-test-size";

export type ModelTestSizeFieldProps = {
  disabled?: boolean;
  mode: string;
  onPatchValues: (patch: Partial<ModelTestValues>) => void;
  /** 生效的尺寸来源；null = 尺寸由外部传入（渲染尺寸选择器）。 */
  sizeSource?: SizeSource | null;
  /** 尺寸来源对应的那张图（data URL / 可访问路径）—— 声明了来源时读它的像素大小。 */
  sourceImageSrc?: string | undefined;
  values: ModelTestValues;
};

export const ModelTestSizeField = ({
  disabled,
  mode,
  onPatchValues,
  sourceImageSrc,
  sizeSource = null,
  values,
}: ModelTestSizeFieldProps) => {
  const scene = sceneFromMode(mode);
  const [dimsBySrc, setDimsBySrc] = useState<Record<string, { height: number; width: number }>>({});
  const dims = sourceImageSrc === undefined ? null : (dimsBySrc[sourceImageSrc] ?? null);
  useEffect(() => {
    if (
      sourceImageSrc === undefined ||
      sourceImageSrc === "" ||
      dimsBySrc[sourceImageSrc] !== undefined
    ) {
      return;
    }
    const image = new Image();
    image.onload = () => {
      const size = readNaturalSize(image);
      if (size === null) {
        return;
      }
      setDimsBySrc((prev) => ({ ...prev, [sourceImageSrc]: size }));
    };
    image.src = sourceImageSrc;
    return () => {
      image.onload = null;
    };
  }, [sourceImageSrc, dimsBySrc]);
  if (sizeSource !== null) {
    return (
      <div className="bg-subtle text-ink-muted w-64 min-w-0 rounded-lg px-3 py-2 text-xs">
        {dims === null
          ? sizeSourcePendingHint(sizeSource)
          : `${dims.width} × ${dims.height}（${sizeSourceDimsSuffix(sizeSource)}）`}
      </div>
    );
  }
  return (
    <div className="w-64 min-w-0">
      <ShotSizePicker
        disabled={disabled}
        onChange={(next) => {
          onPatchValues(sizeSpecToValues(next, scene));
        }}
        scene={scene}
        value={sizeValuesToSpec(values)}
      />
    </div>
  );
};
