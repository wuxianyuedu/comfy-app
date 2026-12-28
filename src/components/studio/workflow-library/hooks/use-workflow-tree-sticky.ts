"use client";

import { useCallback, useMemo, useState, type RefObject } from "react";

import { offsetWithin } from "~/lib/dom-rect";

import type { FlatRow } from "../WorkflowLibraryListParts";
import {
  buildTreeStickyAncestors,
  firstVisibleFlatRowIndex,
  type TreeStickyAncestors,
} from "../workflow-tree-sticky";

type UseWorkflowTreeStickyHeadersArgs = {
  enabled: boolean;
  flatRows: ReadonlyArray<FlatRow>;
  measurements: ReadonlyArray<{ end: number }>;
  scrollRef: RefObject<HTMLDivElement | null>;
  treeRef: RefObject<HTMLDivElement | null>;
};

/**
 * 吸顶分组浮层的状态：滚动时只记录当前可视首行的 key；渲染时再从最新的
 * flatRows 反查它的一 / 二级分组 key。折叠把首行移除后浮层自然收起，
 * 不需要用 effect 追着行数组补一次 setState。
 */
export function useWorkflowTreeStickyHeaders({
  enabled,
  flatRows,
  measurements,
  scrollRef,
  treeRef,
}: UseWorkflowTreeStickyHeadersArgs): {
  pinnedHeaderKeys: Array<string>;
  resetPinnedHeaders: () => void;
  syncPinnedHeaders: () => void;
} {
  const ancestorMap = useMemo(() => buildTreeStickyAncestors(flatRows), [flatRows]);
  const [firstVisibleKey, setFirstVisibleKey] = useState<string | null>(null);

  const syncPinnedHeaders = useCallback(() => {
    let nextKey: string | null = null;
    const scroll = scrollRef.current;
    const tree = treeRef.current;
    if (enabled && scroll !== null && tree !== null) {
      const treeOffset = offsetWithin(tree, scroll);
      if (treeOffset !== null) {
        const visibleOffset = scroll.scrollTop - treeOffset;
        if (visibleOffset > 0) {
          const firstIndex = firstVisibleFlatRowIndex(measurements, visibleOffset);
          if (firstIndex !== -1) {
            nextKey = flatRows[firstIndex]?.node.key ?? null;
          }
        }
      }
    }
    setFirstVisibleKey((prev) => (prev === nextKey ? prev : nextKey));
  }, [enabled, flatRows, measurements, scrollRef, treeRef]);

  const resetPinnedHeaders = useCallback(() => {
    setFirstVisibleKey(null);
  }, []);

  const pinnedHeaderKeys = useMemo(() => {
    if (!enabled || firstVisibleKey === null) {
      return [];
    }
    const visibleIndex = flatRows.findIndex((row) => row.node.key === firstVisibleKey);
    let ancestors: TreeStickyAncestors | undefined;
    if (visibleIndex !== -1) {
      ancestors = ancestorMap[visibleIndex];
    }
    const keys: Array<string> = [];
    for (const ancestorIndex of [ancestors?.top, ancestors?.second]) {
      if (ancestorIndex === undefined) {
        continue;
      }
      const row = flatRows[ancestorIndex];
      if (row?.kind === "branch") {
        keys.push(row.node.key);
      }
    }
    return keys;
  }, [ancestorMap, enabled, firstVisibleKey, flatRows]);

  return { pinnedHeaderKeys, resetPinnedHeaders, syncPinnedHeaders };
}
