"use client";

import type { RefObject } from "react";
import { FileText } from "lucide-react";
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import type { ElementBoxRef } from "~/components/ui/use-element-box";
import type { ExpansionSet } from "~/components/ui/expansion-set";
import type { LogDensity, LogFontSize } from "./log-display-prefs";
import type { LogEntry } from "./log-store";
import type { useVirtualWindow } from "./LogPanelParts";
import { rowHeightFor } from "./log-virtual";
import { LogRow } from "./LogRow";

type VirtualWindow = ReturnType<typeof useVirtualWindow>;

/** 日志面板的空态：三种「为什么空」各配一个出口。 */
const LogEmptyState = ({
  description,
  isFilteredEmpty,
  onClearFilters,
  onOpenComfyui,
  rawLogCount,
  total,
}: {
  description: string | undefined;
  isFilteredEmpty: boolean;
  onClearFilters: () => void;
  onOpenComfyui: () => void;
  rawLogCount: number;
  total: number;
}) => {
  return (
    <EmptyState
      action={
        isFilteredEmpty ? (
          <Button onClick={onClearFilters} size="sm" variant="outline">
            清空筛选
          </Button>
        ) : rawLogCount === 0 ? (
          <Button onClick={onOpenComfyui} size="sm" variant="outline">
            去 ComfyUI 页
          </Button>
        ) : undefined
      }
      description={description}
      icon={FileText}
      title={total === 0 ? (rawLogCount === 0 ? "暂无日志" : "没有匹配的日志") : "本页无内容"}
      variant="panel"
    />
  );
};

export type LogPanelBodyProps = {
  bodyBoxRef: ElementBoxRef;
  bodyRef: RefObject<HTMLDivElement | null>;
  density: LogDensity;
  emptyDescription: string | undefined;
  expansion: ExpansionSet;
  fontSize: LogFontSize;
  isFilteredEmpty: boolean;
  measureRow: VirtualWindow["measureRow"];
  onClearFilters: () => void;
  onOpenComfyui: () => void;
  onScroll: () => void;
  pageLogs: Array<LogEntry>;
  rawLogCount: number;
  rows: VirtualWindow["rows"];
  rowWindow: VirtualWindow["rowWindow"];
  scrollHeight: number;
  search: string;
  setScrollTop: (top: number) => void;
  showDetails: boolean;
  total: number;
  wrap: boolean;
};

/** 日志面板的滚动视口与虚拟行窗口。 */
export const LogPanelBody = ({
  bodyBoxRef,
  bodyRef,
  density,
  emptyDescription,
  expansion,
  fontSize,
  isFilteredEmpty,
  measureRow,
  onClearFilters,
  onOpenComfyui,
  onScroll,
  pageLogs,
  rawLogCount,
  rowWindow,
  rows,
  scrollHeight,
  search,
  setScrollTop,
  showDetails,
  total,
  wrap,
}: LogPanelBodyProps) => {
  return (
    <div
      className="custom-scrollbar bg-canvas-deep/60 flex-1 overflow-y-auto"
      onScroll={onScroll}
      ref={(el) => {
        bodyRef.current = el;
        bodyBoxRef(el);
        /* 量到之后把「滚动位置」一并同步一次：`useElementBox` 的观察者回调里
         * `scrollTop` 可能已经变了（面板加宽会让换行数变化、进而改变滚动范围），
         * 而出口只管盒子、不管滚动。这里在回调 ref（外部系统通知）里同步。 */
        setScrollTop(el?.scrollTop ?? 0);
      }}
    >
      {pageLogs.length === 0 ? (
        <LogEmptyState
          description={emptyDescription}
          isFilteredEmpty={isFilteredEmpty}
          onClearFilters={onClearFilters}
          onOpenComfyui={onOpenComfyui}
          rawLogCount={rawLogCount}
          total={total}
        />
      ) : (
        /* 虚拟窗口：外层撑出估算总高（滚动条长度与真实内容一致），内层
         * `translateY` 到当前窗口的起点——只挂视口内的行。 */
        <div className="relative w-full" style={{ height: `${scrollHeight}px` }}>
          <div
            className="absolute top-0 left-0 w-full"
            style={{
              transform: `translateY(${rows[rowWindow.start]?.start ?? 0}px)`,
            }}
          >
            {/* `data-log-index`：这一行在整页里的绝对序号（不是它在当前窗口里
             * 的第几个）。它同时是测试量「渲染了哪一段」的落点，因此序号口径
             * 必须是页内绝对的——窗口一变，同一个序号还得指着同一行。 */}
            {rowWindow.entries.map((entry, offset) => {
              const index = rowWindow.start + offset;
              return (
                <div
                  data-log-index={index}
                  key={entry.id}
                  ref={measureRow}
                  /* 行盒 minHeight = 位置表的高度：实测前它是下限（多行内容撑得开，
                   * 不与后一行重叠）；实测回填后它就是实际高度——估高偏保守多出的
                   * 那一行空白随之收掉。行自身不再写死 height，按内容自然高度渲染。 */
                  style={{
                    minHeight: `${rows[index]?.size ?? rowHeightFor(density, fontSize)}px`,
                  }}
                >
                  <LogRow
                    density={density}
                    entry={entry}
                    expanded={expansion.isExpanded(entry.id)}
                    fontSize={fontSize}
                    keyword={search}
                    onToggleExpand={expansion.toggle}
                    showDetails={showDetails}
                    wrap={wrap}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
