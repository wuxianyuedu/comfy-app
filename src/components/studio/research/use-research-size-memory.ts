"use client";

/**
 * 素材库「尺寸选择记忆」的逻辑层（维度 B · Stage 2）：三条生成 hook 共用的
 * 尺寸参数状态 —— 默认值起、挂载后恢复本机记住的两键、写侧同步落盘。
 * 只在这里实现一次（硬规则 20：不复制孪生对）。记忆是增强不是功能：
 * `libraryKey` 缺省 / storage 不可用时静默降级为不记忆。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  RESEARCH_ASPECT_KEY,
  RESEARCH_DEFAULT_ASPECT,
  RESEARCH_DEFAULT_RESOLUTION,
  RESEARCH_RESOLUTION_KEY,
  type ResearchSizeValue,
} from "./research-size";
import { readSavedSize, saveSizeMemory } from "./research-size-memory";

export function useResearchSizeMemory(libraryKey: string | undefined) {
  const [generationParams, setGenerationParams] = useState<Record<string, string>>({
    [RESEARCH_ASPECT_KEY]: RESEARCH_DEFAULT_ASPECT,
    [RESEARCH_RESOLUTION_KEY]: RESEARCH_DEFAULT_RESOLUTION,
  });
  const sizeRef = useRef(generationParams);

  const setGenerationParam = useCallback(
    (key: string, value: string) => {
      const next = { ...sizeRef.current, [key]: value };
      sizeRef.current = next;
      setGenerationParams(next);
      if (libraryKey !== undefined && libraryKey !== "") {
        saveSizeMemory(libraryKey, next);
      }
    },
    [libraryKey],
  );

  /* 挂载后恢复本机记住的尺寸（只盖两键；水合安全 —— 不在创建期读 storage）。 */
  useEffect(() => {
    if (libraryKey === undefined || libraryKey === "") {
      return;
    }
    const saved: ResearchSizeValue | null = readSavedSize(libraryKey);
    if (saved === null) {
      return;
    }
    const next = {
      ...sizeRef.current,
      ...(saved.aspectRatio === "" ? {} : { [RESEARCH_ASPECT_KEY]: saved.aspectRatio }),
      ...(saved.resolution === "" ? {} : { [RESEARCH_RESOLUTION_KEY]: saved.resolution }),
    };
    sizeRef.current = next;
    setGenerationParams(next);
  }, [libraryKey]);

  return { generationParams, setGenerationParam };
}
