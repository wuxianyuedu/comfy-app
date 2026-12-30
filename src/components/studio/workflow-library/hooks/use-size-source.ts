"use client";

// 尺寸来源开关的编排（第②层，从 WorkflowCanvasNodePreview 拆出以满足函数长度）：
// 尺寸来源**只由工作流指定**（`paramMap.sizeSource.mode:<模式>`）——图片卡上的
// 「作为视频尺寸 / 作为图片尺寸」开关打开时写入该图对应的来源值，关闭时删除该模式声明。
// 读的是参数落点 hook 合并后的生效 paramMap，写走它的 commitParamMap（先并本地态再
// 落库），避免这一笔覆盖在飞连线改动。没有模式时只读展示，不提供切换。

import { useCallback } from "react";

import { isVideoMode } from "~/lib/workflow/workflow-exposed-params";
import {
  sizeSourceForMode,
  sizeSourceToggleLabel,
  withSizeSource,
  type SizeSource,
} from "~/lib/workflow/workflow-size-source";

export function useSizeSource({
  commitParamMap,
  effectiveMode,
  effectiveParamMap,
}: {
  commitParamMap: (next: Record<string, unknown>) => void;
  effectiveMode: string | null;
  effectiveParamMap: Record<string, unknown>;
}) {
  const sizeSource = sizeSourceForMode(effectiveParamMap, effectiveMode);
  /* 视频类写「作为视频尺寸」，生图类写「作为图片尺寸」—— 开关两类模式都有，只是措辞不同。 */
  const toggleLabel = sizeSourceToggleLabel(isVideoMode(effectiveMode));
  const onSizeSourceChange = useCallback(
    (from: SizeSource | null) => {
      if (effectiveMode === null) {
        return;
      }
      commitParamMap(
        withSizeSource({
          paramMap: effectiveParamMap,
          mode: effectiveMode,
          from,
        }),
      );
    },
    [commitParamMap, effectiveMode, effectiveParamMap],
  );
  return { onSizeSourceChange, sizeSource, toggleLabel };
}
