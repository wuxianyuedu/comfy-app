"use client";

import type { RefObject } from "react";
import { emitAppEvent } from "~/lib/app-events";
import { textHandler } from "~/lib/form-props";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { SectionLabel } from "~/components/ui/section-label";
import { Skeleton } from "~/components/ui/skeleton";
import { SideNavShell } from "./SideNavShell";
import { AdapterNav } from "./model-adapters/AdapterNav";
import type { useModelAdapters } from "./hooks/use-model-adapters";
import {
  ModelAdaptersErrorState,
  toModelFilter,
  toModelSort,
  type ModelFilter,
  type ModelSort,
} from "./ModelAdaptersViewParts";

export const ModelAdaptersSideNav = ({
  activeMode,
  addMode,
  candidates,
  draft,
  error,
  loading,
  modelFilter,
  modelSearch,
  modelSort,
  onSelectMode: setActiveMode,
  retry,
  selectedModel,
  selectModel,
  setModelFilter,
  setModelSearch,
  setModelSort,
  setPendingRemove,
  summaryByName,
}: {
  activeMode: string | null;
  addMode: (mode: string) => void;
  candidates: ReturnType<typeof useModelAdapters>["candidates"];
  draft: ReturnType<typeof useModelAdapters>["draft"];
  error: ReturnType<typeof useModelAdapters>["error"];
  loading: boolean;
  modelFilter: ModelFilter;
  modelSearch: string;
  modelSort: ModelSort;
  onSelectMode: (mode: string | null) => void;
  retry: () => void;
  selectedModel: string;
  selectModel: (model: string) => void;
  setModelFilter: (value: ModelFilter) => void;
  setModelSearch: (value: string) => void;
  setModelSort: (value: ModelSort) => void;
  setPendingRemove: (mode: string | null) => void;
  summaryByName: Map<string, ReturnType<typeof useModelAdapters>["summary"][number]>;
}) => {
  return (
    <SideNavShell heading={<SectionLabel>选择要配置的模型</SectionLabel>} label="选择要配置的模型">
      {loading ? (
        /* 骨架屏（相关记录）：与模型树条目同形的占位条。 */
        <div aria-label="加载中" className="flex flex-col gap-2 pt-2" role="status">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton className="h-8 w-full rounded-lg" key={i} />
          ))}
        </div>
      ) : error !== null && candidates.length === 0 ? (
        <ModelAdaptersErrorState error={error} onRetry={retry} />
      ) : candidates.length === 0 ? (
        <div className="bg-subtle text-ink-muted mt-2 rounded-lg px-3 py-2 text-xs">
          <p>
            还没有远端模型 —— 到「设置 → 远程模型」添加用途为 图像 / 视频 的远端条目后，
            回来为它配置各模式的输入输出。
          </p>
          <Button
            className="mt-2"
            onClick={() => {
              emitAppEvent("workspace:navigate", { section: "llmRemote", view: "settings" });
            }}
            size="xs"
            variant="outline"
          >
            去设置 → 远程模型
          </Button>
        </div>
      ) : (
        <>
          <div className="mb-2 flex flex-col gap-1.5">
            <Input
              aria-label="搜索模型"
              className="h-8 text-xs"
              onChange={textHandler(setModelSearch)}
              placeholder="搜索模型 / 模式"
              value={modelSearch}
            />
            <NativeSelect
              aria-label="筛选模型"
              className="w-full"
              onChange={(e) => {
                setModelFilter(toModelFilter(e.target.value));
              }}
              size="sm"
              value={modelFilter}
            >
              <NativeSelectOption value="all">全部模型</NativeSelectOption>
              <NativeSelectOption value="unconfigured">只看未配置</NativeSelectOption>
              <NativeSelectOption value="official">只看官方</NativeSelectOption>
              <NativeSelectOption value="cloud">只看云端</NativeSelectOption>
              <NativeSelectOption value="override">只看本机覆盖</NativeSelectOption>
            </NativeSelect>
            <NativeSelect
              aria-label="排序模型"
              className="w-full"
              onChange={(e) => {
                setModelSort(toModelSort(e.target.value));
              }}
              size="sm"
              value={modelSort}
            >
              <NativeSelectOption value="name">按名称</NativeSelectOption>
              <NativeSelectOption value="modes">按模式数</NativeSelectOption>
              <NativeSelectOption value="status">按配置状态</NativeSelectOption>
            </NativeSelect>
          </div>
          <AdapterNav
            activeMode={activeMode}
            activeModel={selectedModel}
            candidates={candidates}
            draft={draft}
            modelFilter={modelFilter}
            modelSearch={modelSearch}
            modelSort={modelSort}
            onAddMode={addMode}
            onRemoveMode={(mode) => {
              setPendingRemove(mode);
            }}
            onSelectMode={setActiveMode}
            onSelectModel={selectModel}
            sourceOf={(name) => summaryByName.get(name)}
          />
        </>
      )}
    </SideNavShell>
  );
};

export const ModelAdaptersMessageBlock = ({
  message,
  messageRef,
  save,
}: {
  message: ReturnType<typeof useModelAdapters>["message"];
  messageRef: RefObject<HTMLDivElement | null>;
  save: () => Promise<boolean>;
}) => {
  return (
    <>
      {message && (
        <div
          aria-live={message.kind === "ok" ? "polite" : "assertive"}
          className={`mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
            message.kind === "ok"
              ? "bg-success/10 text-success-strong"
              : "bg-destructive/10 text-destructive"
          }`}
          ref={messageRef}
          role={message.kind === "ok" ? "status" : "alert"}
          tabIndex={-1}
        >
          <span className="min-w-0 flex-1">
            <span className="font-medium">{message.kind === "ok" ? "成功：" : "失败："}</span>
            {message.text}
          </span>
          {message.kind === "err" && (
            <Button
              className="shrink-0 px-2 py-1 text-xs"
              onClick={() => {
                void save();
              }}
              size="xs"
              variant="outline"
            >
              重试保存
            </Button>
          )}
        </div>
      )}
    </>
  );
};
