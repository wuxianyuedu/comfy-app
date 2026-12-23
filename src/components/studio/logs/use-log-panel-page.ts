"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { countAfterPage } from "~/lib/page-window";
import { dedupeRepeats, selectFirstPageWindow, selectPageLogs, type LogEntry } from "./log-store";
import type { LogDensity, LogFontSize } from "./log-display-prefs";
import { useVirtualWindow } from "./LogPanelParts";

/* 面板关闭时喂给分页/布局 memo 的稳定空数组（引用恒定，memo 据此不随
 * header.filteredLogs 每 2s 变化而重算整页前缀和）。 */
const NO_LOG_ENTRIES: Array<LogEntry> = [];

/**
 * 分页切片、第 1 页锚定窗口、连续重复折叠与虚拟窗口。
 * 面板关闭时整体短路（引用恒定的空数组），不随每 2s 的日志追加重算。
 */
export function useLogPanelPage(input: {
  anchorId: string | null;
  bodyRef: RefObject<HTMLDivElement | null>;
  density: LogDensity;
  expansionMap: Record<string, boolean>;
  filteredLogs: Array<LogEntry>;
  fontSize: LogFontSize;
  isOpen: boolean;
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  showDetails: boolean;
  viewportHeight: number;
  viewportWidth: number;
  wrap: boolean;
}) {
  const {
    anchorId,
    bodyRef,
    density,
    expansionMap,
    filteredLogs,
    fontSize,
    isOpen,
    page,
    pageSize,
    setPage,
    showDetails,
    viewportHeight,
    viewportWidth,
    wrap,
  } = input;
  const [scrollTop, setScrollTop] = useState(0);
  const viewLogs = isOpen ? filteredLogs : NO_LOG_ENTRIES;

  /* 分页在过滤后的时间线上做（时间倒序，第 1 页最新）。页码越界时钳回，
   * 并把 store 里的 page 一并归位，避免「看着第 1 页、state 里却是第 9 页」。 */
  const {
    entries: rawPageLogs,
    page: safePage,
    totalPages,
  } = useMemo(() => selectPageLogs(viewLogs, page, pageSize), [viewLogs, page, pageSize]);

  /* 第 1 页用锚定窗口：不锚定时窗口每来一条新日志就前移一格，首行节点被卸载、
   * 用户刚框住的选区当场消失。锚定后窗口原地不动，新行列在其后；
   * 「后面还有多少条新的」由 truncatedFromEnd 给出。 */
  const anchored = useMemo(
    () => (safePage === 1 ? selectFirstPageWindow(viewLogs, anchorId, pageSize) : null),
    [safePage, viewLogs, anchorId, pageSize],
  );
  const visibleLogs = anchored ? anchored.entries : rawPageLogs;
  /* 当前窗口之后还有多少条更新的日志（锚定窗口直接给出；历史页则按页码算）。 */
  const unseenAfterView = anchored
    ? anchored.truncatedFromEnd
    : countAfterPage(viewLogs.length, safePage, pageSize);

  /* 连续重复行折叠只影响显示（见 log-store 的 dedupeRepeats），不改时间线。 */
  const pageLogs = useMemo(() => dedupeRepeats(visibleLogs), [visibleLogs]);

  /* 行位置表 + 视口窗口（纯派生，沉在 useVirtualWindow）：位置表按整页算
   * （单调前缀和），`start[i]` 必须对得上前面所有行高之和，否则 `translateY`
   * 与滚动条会各说各话。`viewportWidth` 为 0（首帧未量到 / jsdom 不做布局）时
   * `layoutRows` 只按显式换行估高——宁可少估，也不瞎估。 */
  const { rows, scrollHeight, rowWindow, measureRow } = useVirtualWindow({
    pageLogs,
    wrap,
    viewportWidth,
    viewportHeight,
    scrollTop,
    expansionMap,
    density,
    fontSize,
    stripPrefixes: !showDetails,
  });

  useEffect(() => {
    if (page !== safePage) {
      setPage(safePage);
    }
  }, [page, safePage, setPage]);

  /* 换页时把滚动位置收回头部并同步 `scrollTop`：虚拟化后「渲染哪一段」由
   * `scrollTop` 算出，停在上一页纵深会让窗口滑到末尾，用户看到「翻页后内容
   * 跑到一半、顶部空着」。`safePage` 是钳过边界的真实页码。 */
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      return;
    }
    el.scrollTop = 0;
    setScrollTop(0);
  }, [bodyRef, safePage]);

  return {
    measureRow,
    pageLogs,
    rowWindow,
    rows,
    safePage,
    scrollHeight,
    scrollTop,
    setScrollTop,
    totalPages,
    unseenAfterView,
    visibleLogs,
  };
}
