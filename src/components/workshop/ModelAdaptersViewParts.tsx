"use client";

import { emitAppEvent } from "~/lib/app-events";
import { isRecord } from "~/lib/is-record";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { Button } from "~/components/ui/button";
import { ReadErrorState } from "~/components/ui/read-error-state";

/** 按模式替换草稿中的一份适配配置。 */
export function replaceAdapter<T extends { mode: string }>(
  draft: Array<T>,
  mode: string,
  updater: (adapter: T) => T,
): Array<T> {
  return draft.map((adapter) => (adapter.mode === mode ? updater(adapter) : adapter));
}

/** 绑定草稿 setter，返回按模式更新适配配置的回调。 */
export function makeAdapterUpdater(
  setDraft: (updater: (prev: Array<RemoteModeAdapter>) => Array<RemoteModeAdapter>) => void,
) {
  return (mode: string, updater: (adapter: RemoteModeAdapter) => RemoteModeAdapter) => {
    setDraft((prev) => replaceAdapter(prev, mode, updater));
  };
}

/** 构造模型适配导出文件的对象与文件名（整份或当前模型）。 */
export function adapterExportPayload(
  scope: "current" | "all",
  selectedModel: string,
  draft: Array<{ mode: string }>,
) {
  const payload =
    scope === "all"
      ? { version: 1, models: [{ model: selectedModel, adapters: draft }] }
      : { version: 1, model: selectedModel, adapters: draft };
  const name =
    scope === "all" ? "model-adapters-all.json" : `model-adapters-${selectedModel || "model"}.json`;
  return { payload, name };
}

/** 导入文件的两种形态：扁平 `Array<adapters>` 与 `{ models: [{ adapters }] }`。 */
export function pickFirstAdapters(models: unknown): unknown {
  if (!Array.isArray(models)) {
    return null;
  }
  const first: unknown = models[0];
  return isRecord(first) ? first["adapters"] : null;
}

/** 模型筛选/排序下拉的取值走类型守卫收窄（`as` 会把任意串塞进联合类型）。 */
export type ModelFilter = "all" | "unconfigured" | "official" | "cloud" | "override";

export const MODEL_FILTERS: ReadonlyArray<ModelFilter> = [
  "all",
  "unconfigured",
  "official",
  "cloud",
  "override",
];

export function toModelFilter(value: string): ModelFilter {
  return MODEL_FILTERS.find((f) => f === value) ?? "all";
}

export type ModelSort = "name" | "modes" | "status";

export function toModelSort(value: string): ModelSort {
  return value === "modes" || value === "status" ? value : "name";
}

/** 跳到「设置 → 远程模型」的一枚次级出口（error 与 empty 两档都挂同一个动作，§12.12）。 */
export const RemoteModelSettingsButton = () => {
  return (
    <Button
      onClick={() => {
        emitAppEvent("workspace:navigate", { section: "llmRemote", view: "settings" });
      }}
      size="sm"
      variant="ghost"
    >
      去设置 → 远程模型
    </Button>
  );
};

/** 远端模型配置读取失败的整屏错误态（相关记录）：抽出来让主函数保持在 400 行硬闸内。 */
export const ModelAdaptersErrorState = ({
  error,
  onRetry,
}: {
  error: string;
  onRetry: () => void;
}) => {
  return (
    <ReadErrorState
      description={error}
      minHeightClass="min-h-40"
      onRetry={onRetry}
      secondary={<RemoteModelSettingsButton />}
      title="远端模型配置读取失败"
    />
  );
};

/** 当前模型的适配存档读取失败（查询失败 ≠ 还没配置，不能拿空数组冒充）。 */
export const ModelAdaptersArchiveErrorState = ({
  error,
  onRetry,
}: {
  error: string;
  onRetry: () => void;
}) => {
  return (
    <ReadErrorState
      description={error}
      minHeightClass="min-h-40"
      onRetry={onRetry}
      title="适配存档读取失败"
    />
  );
};
