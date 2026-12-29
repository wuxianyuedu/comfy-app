"use client";

import { useCallback, useMemo, useState } from "react";
import type { LogEntry } from "./log-store";
import {
  LOG_MESSAGE_OVERHEAD,
  UNMEASURED_WINDOW_ROWS,
  layoutRows,
  scrollHeightOf,
  visibleRange,
} from "./log-virtual";
import type { LogDensity } from "./log-virtual";
import type { LogFontSize } from "./log-display-prefs";
import { stripCategoryPrefixes } from "./log-row-style";
import { isCliJsonLine } from "~/lib/log/log-cli-json";

/**
 * 页脚的一行摘要：说清「现在看的是哪一段、还有多少」。
 * 搜索词会收窄结果，因此它出现在数字里是必要的（否则「共 12 条」会被读成全部）；
 * 用「命中」与计数徽标的「筛选命中」同口径。
 */
/** 行位置表 + 视口窗口（纯派生，§17.1：删掉 JSX 也能测）：可展开的原始输出行
 *  折叠态强制单行、展开态用行高常量；判据走共享 `isCliJsonLine`，与 `LogRow` 同口径。
 *  量不到视口高度（jsdom / 首帧）就整页渲染：虚拟化是优化，不该变成「内容看不见」。 */
export function useVirtualWindow(input: {
  density: LogDensity;
  expansionMap: Record<string, boolean>;
  fontSize: LogFontSize;
  pageLogs: Array<LogEntry>;
  scrollTop: number;
  /** 精简列档：行首类别前缀一并隐藏（相关记录），估高与实测都按剥掉前缀后的正文算。 */
  stripPrefixes: boolean;
  viewportHeight: number;
  viewportWidth: number;
  wrap: boolean;
}) {
  const {
    density,
    expansionMap,
    fontSize,
    pageLogs,
    scrollTop,
    viewportHeight,
    viewportWidth,
    wrap,
    stripPrefixes,
  } = input;
  const cliJsonIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of pageLogs) {
      if (isCliJsonLine(entry.message)) {
        ids.add(entry.id);
      }
    }
    return ids;
  }, [pageLogs]);
  const expandedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const key of Object.keys(expansionMap)) {
      if (expansionMap[key] === true) {
        ids.add(key);
      }
    }
    return ids;
  }, [expansionMap]);
  /* 精简列档下的**显示正文**：估高、实测、渲染三处都用它，口径才一致。 */
  const displayMessageOf = useCallback(
    (entry: LogEntry) => (stripPrefixes ? stripCategoryPrefixes(entry.message) : entry.message),
    [stripPrefixes],
  );
  /* 软换行估高用的是**正文列**可用宽度，不是整面板宽：时刻/级别/来源/复制这几列
   * 占了约 `LOG_MESSAGE_OVERHEAD` px，直接拿整宽会低估行数、把多行正文裁掉。 */
  const messageWidth = Math.max(200, viewportWidth - LOG_MESSAGE_OVERHEAD);
  /* 实测高度校正表（相关记录的机制，相关记录起双向）：估高的字符宽度系数只能取均值，
   * 行盒用 minHeight 渲染、内容实测后回填，位置表以实测为准——多行不截断、
   * 估多了的空行收掉。键带上面板宽度：同一消息在不同宽度下折行数不同，
   * 宽度变了旧实测自然失效（不用再开一个 effect 去清）。 */
  const [heightOverrides, setHeightOverrides] = useState<ReadonlyMap<string, number>>(new Map());
  const heightOf = useCallback(
    (message: string) => heightOverrides.get(`${viewportWidth}:${message}`),
    [heightOverrides, viewportWidth],
  );
  const { rows, totalSize } = useMemo(
    () =>
      layoutRows(
        pageLogs.map((entry) => ({ id: entry.id, message: displayMessageOf(entry) })),
        wrap,
        wrap ? messageWidth : 0,
        {
          expandedIds,
          singleLineIds: cliJsonIds,
          density,
          fontSize,
          heightOf,
        },
      ),
    [
      pageLogs,
      displayMessageOf,
      wrap,
      messageWidth,
      expandedIds,
      cliJsonIds,
      density,
      fontSize,
      heightOf,
    ],
  );
  const { height: scrollHeight } = scrollHeightOf(totalSize);
  const rowWindow = useMemo(() => {
    if (viewportHeight <= 0) {
      /* 未量到视口（打开面板的首帧；jsdom 也在此）**不再整页渲染**：2000 行
       * ≈ 1.5 万节点一次性挂载，真机打开冻结数秒（相关记录）。改渲染**贴底的
       * 最后一段**——页 1 贴底语义下用户此刻看到的就是这段；量测到位后由
       * 虚拟窗口接管。 */
      const start = Math.max(0, pageLogs.length - UNMEASURED_WINDOW_ROWS);
      return { start, end: pageLogs.length, entries: pageLogs.slice(start) };
    }
    const range = visibleRange(rows, scrollTop, viewportHeight);
    return {
      start: range.start,
      end: range.end,
      entries: pageLogs.slice(range.start, range.end),
    };
  }, [rows, scrollTop, viewportHeight, pageLogs]);
  /* 行盒挂载 / 重渲染时实测一次**内容**高度（ref 回调，提交阶段元素已在树上）：
   * 与位置表差超过 1px 才记（含变矮——估高偏保守多出的空行，相关记录），
   * 实测 == 记录值后不再写入，循环自然收敛。jsdom 里 offsetHeight 恒 0，不触发。
   * 展开行的高度是常量（LOG_ROW_EXPANDED），不参与实测。 */
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (el === null) {
        return;
      }
      const index = Number(el.dataset["logIndex"]);
      const entry = pageLogs[index];
      if (entry === undefined || expandedIds.has(entry.id)) {
        return;
      }
      const content = el.firstElementChild;
      const actual = content instanceof HTMLElement ? content.offsetHeight : 0;
      if (actual <= 0) {
        return;
      }
      const key = `${viewportWidth}:${displayMessageOf(entry)}`;
      const estimated = rows[index]?.size ?? 0;
      if (Math.abs(actual - estimated) > 1 && heightOverrides.get(key) !== actual) {
        const next = new Map(heightOverrides);
        next.set(key, actual);
        setHeightOverrides(next);
      }
    },
    [pageLogs, expandedIds, displayMessageOf, viewportWidth, rows, heightOverrides],
  );
  return { rows, scrollHeight, rowWindow, measureRow };
}
