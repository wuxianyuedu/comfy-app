/**
 * 素材库「尺寸选择记忆」（维度 B · Stage 2）：每库记住上次选的宽高比 / 分辨率档，
 * 下次进入自动带出。走 `~/lib/browser-storage` 的唯一出口（SSR 安全、坏数据回落、
 * 写失败静默 —— 记忆是增强不是功能），键带版本号：形状变了换键，不猜旧数据。
 * 本模块无 React、无副作用，可直接单测。
 */
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";

import {
  RESEARCH_ASPECT_KEY,
  RESEARCH_RESOLUTION_KEY,
  readResearchSize,
  type ResearchSizeValue,
} from "./research-size";

/** 持久化键：libraryKey → 尺寸两参数。 */
const STORAGE_KEY = "comfyapp.research.sizeMemory.v1";

type SizeMemoryShape = Record<string, Record<string, string>>;

/** 读某库记住的尺寸；没存过 / 只有空值 → null（调用处保持默认）。 */
export function readSavedSize(libraryKey: string): ResearchSizeValue | null {
  const all = readStorageJson<SizeMemoryShape>(STORAGE_KEY, {});
  const params = all[libraryKey];
  if (params === undefined) {
    return null;
  }
  const size = readResearchSize(params);
  if (size.aspectRatio === "" && size.resolution === "") {
    return null;
  }
  return size;
}

/** 把某库当前的尺寸两参数记下来（只写这两键，其余生成参数不入记忆）。 */
export function saveSizeMemory(libraryKey: string, params: Readonly<Record<string, string>>): void {
  const all = readStorageJson<SizeMemoryShape>(STORAGE_KEY, {});
  const size = readResearchSize(params);
  writeStorageJson(STORAGE_KEY, {
    ...all,
    [libraryKey]: {
      [RESEARCH_ASPECT_KEY]: size.aspectRatio,
      [RESEARCH_RESOLUTION_KEY]: size.resolution,
    },
  });
}
