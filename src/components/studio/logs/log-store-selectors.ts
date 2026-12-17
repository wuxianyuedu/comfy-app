"use client";

/**
 * log-store — 日志面板全局状态单例（Zustand）。规范 07 §7.4：日志状态用 Zustand、不用 React Context。
 * 时间线契约：① 排序键 `(time, seq)`，seq 只是同毫秒内稳定次键；② 多路读到的同一行按
 * `time + level + message` 去重；③ 读不到时刻的裸文本行钳到当时本地时刻，不落到历史行之前（ISSUE #346）。
 */
// #6444 拆件：日志面板的**派生选择器** —— 已读水位与贴底基线的读数，
// 以及「面板怎么切一页 / 要不要贴底 / 来了几条新的」四问。

import { tailPages, tailWindow } from "~/lib/page-window";

/* 类型与共享叶子（`log-types`）+ 采集 / 解析 / 过滤纯函数（`log-analysis`）
 * 都从这里进入；主文件只留 store state / actions / selector。类型与函数
 * 通过底部 `export * from` 一并 re-export，消费者
 * `from "~/components/studio/logs/log-store"` 的路径**完全不变**。 */
import type { LogEntry } from "./log-types";
/* 只取类型：选择器不改状态，只读状态形状。 */
import type { LogStoreState } from "./log-store-state";

/* ── 已读水位与贴底基线 ─────────────────────────────────────────────── */

/**
 * 「已读水位」的内容：**已读过哪些条目**（id 集合）。用条目身份而不是条数（ISSUE #262 复审改掉的口径）：
 * 条数在时间线有上限时不再单调，「当前长度 − 上次长度」恒为 0，页脚永远报不出「有 N 条新的日志」；
 * 身份口径下新条目天然不在水位里，被挤掉多少旧行都不影响计数。
 */
function watermarkIds(entries: Array<LogEntry>): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const entry of entries) {
    ids.add(entry.id);
  }
  return ids;
}

/**
 * 取「已读水位」：**此刻时间线里已有的全部条目**，语义是「此刻之前的不算新的，之后到的才算」。
 * ⚠️ 只能由显式动作整体替换（翻页 / 切筛选 / 搜索 / 打开面板），写入时不能顺手扩展——否则
 * 刚到的行当场被标成已读、页脚永远报 0（ISSUE #262 复审）；也不能只取当前页那 200 条。
 */
export function currentWatermark(state: LogStoreState): ReadonlySet<string> {
  return watermarkIds(state.filteredLogs);
}

/** 打开面板 / 首次取水位时的基准：当前这一段就是用户正在看的。 */
export function followBaselineOf(state: LogStoreState): number {
  return Math.max(0, state.filteredLogs.length - 1);
}

/**
 * 重取第 1 页锚点：当前窗口（尾部 pageSize 条）的头一条。
 * 「转到最新」的每个动作都调用它——打开面板 / 回到最新 / 换页 / 切筛选 / 搜索 / 滚到底；
 * 除此之外锚点不动，这是「看得正起劲的那一段不要被新日志推走」的实现（见 `anchorId`）。
 */
export function anchorOf(state: LogStoreState): { anchorId: string | null } {
  return { anchorId: headOfFirstPage(state) };
}

function headOfFirstPage(state: LogStoreState): string | null {
  /* 第 1 页的头一条 = 「尾部窗口」的第一条（`~/lib/page-window`）。 */
  return tailWindow(state.filteredLogs, state.pageSize)[0]?.id ?? null;
}

/* ── 派生视图：面板怎么切一页 ───────────────────────────────────────── */

/**
 * 按时间倒序分页：第 1 页是最新的一段，往前翻看更早的日志。
 * 分页在过滤后的时间线（filteredLogs）上做，因此「最新一页」总在 page=1，与 `counts.all` 无关。
 */
export function selectPageLogs(
  logs: Array<LogEntry>,
  page: number,
  pageSize: number,
): { entries: Array<LogEntry>; page: number; totalPages: number } {
  /* 倒序分页的算式收在 `~/lib/page-window`（规范 16 §16.2.4.67）——
   * 同一份账（越界页码钳回、`pageSize` 为 0 不许给出 `Infinity` 页）
   * 此前在这里与视图侧各算一遍。 */
  return tailPages(logs, page, pageSize);
}

/**
 * 第 1 页的**锚定**窗口：锚点还在时间线里就以它为起点往后取 pageSize 条，否则退回尾部默认窗口。
 * 返回的 `truncatedFromEnd` 是窗口后面还有多少条更新的日志，页脚据此说「有 N 条新的日志」。
 * 不能一直用「尾部 pageSize 条」：窗口每轮前移一格会卸载首行、用户选区消失（ISSUE #262 复审）。
 */
export function selectFirstPageWindow(
  logs: Array<LogEntry>,
  anchorId: string | null,
  pageSize: number,
): { entries: Array<LogEntry>; truncatedFromEnd: number } {
  const size = Math.max(1, pageSize);
  if (anchorId !== null) {
    const at = logs.findIndex((entry) => entry.id === anchorId);
    if (at !== -1) {
      const entries = logs.slice(at, at + size);
      return { entries, truncatedFromEnd: logs.length - (at + entries.length) };
    }
  }
  return { entries: tailWindow(logs, size), truncatedFromEnd: 0 };
}

/**
 * 面板是否「已经不在最新」：不在第 1 页，或用户手动上滚离开了底部。
 * 两者都必须给「回到最新」出口，否则用户会以为日志不再刷新（ISSUE #262）。
 */
export function selectShouldPinToLatest(page: number, autoScroll: boolean): boolean {
  return page !== 1 || !autoScroll;
}

/**
 * 停在历史位置期间新来了多少条日志。判据两层：① `revision` 变过（时间线真的变过，迟到的旧时刻行会
 * 插进中间、末条不动）；② 窗口之后确实还有日志——条数由锚定窗口的 `truncatedFromEnd` 给出，长度差
 * 不管用（锚定后长度不变，封顶时长度差恒为 0）。⚠️ 环形缓冲截断不能推进 `revision`。
 */
export function selectNewLogCount(state: {
  autoScroll: boolean;
  /**
   * 用户翻到这一页那一刻，窗口之后本来就有多少条（「已翻过去的历史」）。
   * 计数必须减掉它，否则停在第 2 页会一开口就报「有 200 条新的日志」——那 200 条是
   * 用户自己翻过去的。第 1 页这个值是 0。
   */
  baselineAfterView: number;
  page: number;
  /** 当前窗口之后还有多少条更新的日志。 */
  unseenAfterView: number;
}): number {
  if (!selectShouldPinToLatest(state.page, state.autoScroll)) {
    return 0;
  }
  return Math.max(0, state.unseenAfterView - state.baselineAfterView);
}
