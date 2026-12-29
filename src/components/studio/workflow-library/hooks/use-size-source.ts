"use client";

// 尺寸来源开关的编排（第②层，从 WorkflowCanvasNodePreview 拆出以满足函数长度）：
// 读的是参数落点 hook 合并后的生效 paramMap，写走它的 commitParamMap（先并本地态再
// 落库），避免这一笔覆盖在飞连线改动。没有模式时只读展示，不提供切换。
//
// 生效来源按「工作流级覆盖 > 模式契约默认」解析（`resolveSizeSource`）；打开开关写入
// 的取值跟着本契约里实际可用的图片口走（首帧图生视频写 `first-frame`，图生图写
// `reference-image`）—— 不再固定写死某一种来源。

import { useCallback, useMemo } from "react";

import {
  preferredSizeSourceFor,
  resolveSizeSource,
  withSizeSource,
  type SizeSource,
} from "~/lib/workflow/workflow-size-source";

export function useSizeSource({
  commitParamMap,
  contractInputs,
  contractSizeSource,
  effectiveMode,
  effectiveParamMap,
}: {
  commitParamMap: (next: Record<string, unknown>) => void;
  /** 当前模式契约的口子清单：开关打开写哪个来源、开关显示哪种措辞都按它取。 */
  contractInputs?: ReadonlyArray<string> | undefined;
  /** 模式契约声明的尺寸来源（模式级默认）。 */
  contractSizeSource?: SizeSource | null | undefined;
  effectiveMode: string | null;
  effectiveParamMap: Record<string, unknown>;
}) {
  const sizeSource = resolveSizeSource({
    contractSizeSource,
    mode: effectiveMode,
    paramMap: effectiveParamMap,
  });
  /* 开关打开时写入的来源：契约里实际存在的图片口按偏好顺序取第一个（没有口子清单
   * 时退回 `reference-image` —— 与引入本条词表之前的既有行为一致）。 */
  const toggleSource = useMemo<SizeSource>(
    () => preferredSizeSourceFor(contractInputs ?? []) ?? "reference-image",
    [contractInputs],
  );
  const onSizeSourceChange = useCallback(
    (enabled: boolean) => {
      if (effectiveMode === null) {
        return;
      }
      commitParamMap(
        withSizeSource({
          paramMap: effectiveParamMap,
          mode: effectiveMode,
          from: enabled ? toggleSource : null,
        }),
      );
    },
    [commitParamMap, effectiveMode, effectiveParamMap, toggleSource],
  );
  return { onSizeSourceChange, sizeSource, toggleSource };
}
