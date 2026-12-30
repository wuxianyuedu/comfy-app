"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { offsetWithin } from "~/lib/dom-rect";
import { onNextFrame, type CancelNextFrame } from "~/lib/next-frame";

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
 * 吸顶分组浮层的状态：滚动事件先经 rAF 合并再记录当前可视首行的 key；
 * 渲染时再从最新的 flatRows 反查它的一 / 二级分组 key。flatRows / 测量 /
 * 容器尺寸变化时也会主动重算一帧，避免折叠、切布局或搜索后停在旧分组。
 */
export function useWorkflowTreeStickyHeaders({
  enabled,
  flatRows,
  measurements,
  scrollRef,
  treeRef,
}: UseWorkflowTreeStickyHeadersArgs): {
  pinnedHeaderKeys: Array<string>;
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

  const syncPinnedHeadersRef = useRef(syncPinnedHeaders);
  useEffect(() => {
    syncPinnedHeadersRef.current = syncPinnedHeaders;
  }, [syncPinnedHeaders]);

  const pendingFrameRef = useRef<CancelNextFrame | null>(null);
  const cancelPendingFrame = useCallback(() => {
    pendingFrameRef.current?.();
    pendingFrameRef.current = null;
  }, []);
  const scheduleSync = useCallback(() => {
    if (pendingFrameRef.current !== null) {
      return;
    }
    pendingFrameRef.current = onNextFrame(() => {
      pendingFrameRef.current = null;
      syncPinnedHeadersRef.current();
    });
  }, []);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!enabled || scroll === null) {
      return;
    }
    scroll.addEventListener("scroll", scheduleSync, { passive: true });
    return () => {
      scroll.removeEventListener("scroll", scheduleSync);
      cancelPendingFrame();
    };
  }, [cancelPendingFrame, enabled, scheduleSync, scrollRef]);

  /* 折叠 / 切换分组维度 / 搜索过滤 / 数据刷新都会改变 flatRows 或测量值：
   * 排到下一帧重算一次，旧 key 失效前不会停留或短暂消失。 */
  useEffect(() => {
    if (!enabled) {
      return;
    }
    return onNextFrame(() => {
      syncPinnedHeadersRef.current();
    });
  }, [enabled, flatRows, measurements]);

  /* 容器尺寸变化（窗口缩放 / 布局切换）同样重算，避免偏移还按旧尺寸算。 */
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!enabled || scroll === null || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      scheduleSync();
    });
    observer.observe(scroll);
    return () => {
      observer.disconnect();
    };
  }, [enabled, scheduleSync, scrollRef]);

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

  return { pinnedHeaderKeys };
}
