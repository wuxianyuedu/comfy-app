/**
 * 素材库预设卡的「最近生成结果」缩略图（维度 B · Stage 2）。
 *
 * 预设本身只有文本（提示词 / 标签），数据层没有配图来源 —— 所以缩略图取**该预设
 * 最近一次生成成功的成品图**，按 库 → 预设 记在本机；没生成过就没有缩略图，
 * 卡片维持原样。走 `~/lib/browser-storage` 唯一出口（SSR 安全、写失败静默），
 * 键带版本号：形状变了换键，不猜旧数据。本模块无 React，可直接单测。
 */
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";

/** 持久化键：libraryKey → presetId → 成品图 URL。 */
const STORAGE_KEY = "comfyapp.research.presetThumbs.v1";

type ThumbShape = Record<string, Record<string, string>>;

/** 读某库全部预设的缩略图（没存过 → 空表；一次读整表，避免逐卡读 storage）。 */
export function readPresetThumbs(libraryKey: string): Record<string, string> {
  const all = readStorageJson<ThumbShape>(STORAGE_KEY, {});
  return all[libraryKey] ?? {};
}

/** 记下某预设最近一次的成品图（覆盖旧值）。 */
export function rememberPresetThumb(libraryKey: string, presetId: string, url: string): void {
  const all = readStorageJson<ThumbShape>(STORAGE_KEY, {});
  writeStorageJson(STORAGE_KEY, {
    ...all,
    /* 展开可能不存在的旧表是安全的（undefined 展开为空），不必加空表兜底。 */
    [libraryKey]: { ...all[libraryKey], [presetId]: url },
  });
}
