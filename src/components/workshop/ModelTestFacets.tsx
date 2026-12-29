"use client";

// 测试模型左栏「来源 / 用途」多选筛选（#6534 / #6566）：状态 hook + 一行筛选条组件。
// 从 ModelTestTree 拆出（文件长度棘轮 / §12.13）：ModelTestTree 只管树与交互，筛选自成一块。

import { useCallback, useMemo, useState } from "react";

import { MultiSelectMenu } from "~/components/ui/multi-select-menu";
import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { isRecord } from "~/lib/is-record";

import { MODEL_TEST_KINDS, MODEL_TEST_KIND_LABELS, type ModelTestKind } from "./model-test-config";
import {
  applyModelTreeFacets,
  TREE_SOURCES,
  type ModelTreeEntry,
  type ModelTreeSource,
} from "./model-test-tree";

/** 来源 / 用途多选筛选的本地持久化键（#6534）。 */
const FACETS_STORAGE_KEY = "comfyapp:model-test:tree-facets";

/** 来源 / 用途多选集合。 */
type ModelTreeFacets = { kinds: Array<ModelTestKind>; sources: Array<ModelTreeSource> };

const ALL_FACETS = (): ModelTreeFacets => ({
  kinds: [...MODEL_TEST_KINDS],
  sources: TREE_SOURCES.map((item) => item.id),
});

const isModelTestKind = (value: unknown): value is ModelTestKind =>
  typeof value === "string" && (MODEL_TEST_KINDS as ReadonlyArray<string>).includes(value);
const isModelTreeSource = (value: unknown): value is ModelTreeSource =>
  typeof value === "string" && TREE_SOURCES.some((item) => item.id === value);

/** 来源 / 用途多选筛选的本地恢复（#6534）：坏数据 / 缺项一律回落「全勾」（= 显示全部）。
 *  只认取值空间内的项，脏值丢弃。 */
function readStoredFacets(): ModelTreeFacets {
  const all = ALL_FACETS();
  const raw = readStorageItem(FACETS_STORAGE_KEY);
  if (raw === null) {
    return all;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return all;
    }
    return {
      kinds: Array.isArray(parsed["kinds"]) ? parsed["kinds"].filter(isModelTestKind) : all.kinds,
      sources: Array.isArray(parsed["sources"])
        ? parsed["sources"].filter(isModelTreeSource)
        : all.sources,
    };
  } catch {
    return all;
  }
}

/** 稳定选项清单（§5225 G 档：不在渲染期现建 options 数组）；计数走 counts 映射。 */
const FACET_SOURCE_OPTIONS = TREE_SOURCES.map((item) => ({ label: item.label, value: item.id }));
const FACET_KIND_OPTIONS = MODEL_TEST_KINDS.map((kind) => ({
  label: MODEL_TEST_KIND_LABELS[kind],
  value: kind,
}));

/** 来源 / 用途多选筛选：状态 + 落盘 + 可见条目（#6534）。 */
export function useModelTreeFacets(entries: ReadonlyArray<ModelTreeEntry>) {
  const [facets, setFacets] = useState(readStoredFacets);
  const applyFacets = useCallback((next: ModelTreeFacets) => {
    setFacets(next);
    writeStorageItem(FACETS_STORAGE_KEY, JSON.stringify(next));
  }, []);
  const visibleEntries = useMemo(() => applyModelTreeFacets(entries, facets), [entries, facets]);
  return { applyFacets, facets, visibleEntries };
}

/** 左栏「来源 / 用途」多选筛选条（#6534）：只显示勾选集合，默认全勾；计数取全量条目。
 *  两枚下拉放同一行（#6566）：窄侧栏里 flex-wrap 会折成两行，这里不折行、各自 flex-1 平分宽度。 */
export const ModelTreeFacetBar = ({
  entries,
  facets,
  onChange,
}: {
  entries: ReadonlyArray<ModelTreeEntry>;
  facets: { kinds: Array<ModelTestKind>; sources: Array<ModelTreeSource> };
  onChange: (next: { kinds: Array<ModelTestKind>; sources: Array<ModelTreeSource> }) => void;
}) => {
  const sourceCounts: Record<string, number> = {};
  const kindCounts: Record<string, number> = {};
  for (const entry of entries) {
    sourceCounts[entry.source] = (sourceCounts[entry.source] ?? 0) + 1;
    kindCounts[entry.kind] = (kindCounts[entry.kind] ?? 0) + 1;
  }
  return (
    <div className="flex items-center gap-1.5" data-testid="model-test-facet-row">
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选模型"
        className="min-w-0 flex-1"
        counts={sourceCounts}
        onChange={(next) => {
          onChange({ ...facets, sources: next.filter(isModelTreeSource) });
        }}
        options={FACET_SOURCE_OPTIONS}
        popoverMinWidth={150}
        selected={facets.sources}
      />
      <MultiSelectMenu
        allLabel="全部用途"
        aria-label="按用途筛选模型"
        className="min-w-0 flex-1"
        counts={kindCounts}
        onChange={(next) => {
          onChange({ ...facets, kinds: next.filter(isModelTestKind) });
        }}
        options={FACET_KIND_OPTIONS}
        popoverMinWidth={150}
        selected={facets.kinds}
      />
    </div>
  );
};
