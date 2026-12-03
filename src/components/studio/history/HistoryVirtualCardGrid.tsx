"use client";

import { useAutoAnimate } from "@formkit/auto-animate/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useCallback, useMemo, useRef, useState } from "react";

import { useElementBox } from "~/components/ui/use-element-box";
import { virtualRowOffset } from "~/components/ui/virtual-row-offset";
import { cn } from "~/lib/utils";

import { HistoryTaskCard } from "./HistoryTaskCard";
import { resolveHistoryGridColumns } from "./history-list-derive";
import { HISTORY_GRID_GAP_PX, type HistoryColumnPreference, type TaskItem } from "./history-types";

/**
 * 历史卡片网格的行级虚拟化（队列/历史 11 FPS 排查的落地）：
 * 一页 100 张卡，每张挂缩略图 / TimeAgo / 多个按钮——轮询与模拟进度每次提交
 * 都让整网格陪跑。这里把「一个虚拟项 = 一行卡片」交给 useVirtualizer，
 * 只挂视口附近的几行；滚动锚取 DocumentFrame 的 `[data-document-scroll]`
 * （与 ProjectOutputs 同一形状），量测前（jsdom clientHeight 恒 0）退化为
 * 全量渲染，否则清单会变空白。
 *
 * 大列表不挂 useAutoAnimate：FLIP 要在每次列表变化时量测整网格的盒子，
 * 100 张卡时是主线程 Layout 的主要来源；小列表仍保留条目级过渡动画。
 */

const GAP_PX = HISTORY_GRID_GAP_PX;
/**
 * 行高估计按悬停档取实测值（#5605）：常规档动作排在卡内（实测 242px），
 * 悬停档收成覆盖面板（实测 151px）。旧值 210px 在 4 列悬停档每行多算 59px，
 * 未滚到的行累积成组尾空块。实测口径与 #5607 的覆盖层一致。
 */
export function estimateHistoryRowHeight(hoverReveal: boolean): number {
  return hoverReveal ? 151 : 242;
}
/**
 * 悬停档的**行级**提层（用户反馈：展开面板被下一行盖住）。
 *
 * 虚拟化的每一行是 `position:absolute + transform:translateY`，`transform`
 * 自带一个层叠上下文：卡片身上的 `hover:z-base` 被困在本行内，跨不过下一行
 * 那个同样带 transform 的兄弟。所以提层必须落在**行 div** 上（同级相对网格
 * 容器比较，`z-base` 这档就够，不进视口刻度，规范 16 §16.2.5）。鼠标悬停与
 * 键盘聚焦的面板都要盖住下方格子，两态都得提。
 *
 * 导出是为了让单测钉住这层契约：jsdom 尺寸为 0 恒走未量测兜底，量测分支里的
 * 行 div 渲染不出来，只能直接断言这份常量。
 */
export const HOVER_REVEAL_ROW_Z_CLASS = "hover:z-base focus-within:z-base";
/** 超过这个条数就不接 FLIP 观察器（规范 02 §2.7 的「大子树动 layout」边界）。 */
const ANIMATE_MAX_ITEMS = 30;
const ANIMATE_OPTIONS = {
  duration: 250,
  easing: "ease-out",
  disrespectUserMotionPreference: true,
} as const;

export type HistoryCardGridProps = {
  /** 每行显示几列（#5415）；窄屏由 `resolveHistoryGridColumns` 收敛。 */
  columns: HistoryColumnPreference;
  /** 悬停才显示错误条与底部动作排（实验）。 */
  hoverReveal: boolean;
  isRetrying: (id: string) => boolean;
  isRowBusy: (id: string) => boolean;
  /** 这一条是否被批量选中（#5704）。 */
  isSelected: (id: string) => boolean;
  items: Array<TaskItem>;
  onAddToLibrary: (task: TaskItem) => void;
  onCancel: (id: string) => void;
  onCopyForReprint: (task: TaskItem) => void;
  onOpenDetail: (id: string) => void;
  onOpenFolder: (task: TaskItem) => void;
  onOpenLog: (task: TaskItem) => void;
  onRemove: (id: string) => void;
  onRetry: (task: TaskItem) => void;
  /** 切换这一条的批量选择（#5704）。 */
  onToggleSelected: (id: string) => void;
  progressMap: Record<string, number>;
};

/**
 * 列表项用 memo 包住：父级只在轮询 / 进度推进时重建 props，静止卡的 props
 *（task / 稳定回调 / 布尔）都按值相等，memo 才能真正挡住无效重渲染（§4.8）。
 */
export const HistoryVirtualCardGrid = memo(function HistoryVirtualCardGrid({
  columns,
  hoverReveal,
  isRetrying,
  isRowBusy,
  isSelected,
  items,
  onAddToLibrary,
  onCancel,
  onCopyForReprint,
  onOpenDetail,
  onOpenFolder,
  onOpenLog,
  onRemove,
  onRetry,
  onToggleSelected,
  progressMap,
}: HistoryCardGridProps) {
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [boxRef, box] = useElementBox();
  const [animateRef] = useAutoAnimate<HTMLDivElement>(ANIMATE_OPTIONS);
  const animate = items.length <= ANIMATE_MAX_ITEMS;

  const setListEl = useCallback(
    (el: HTMLDivElement | null) => {
      listRef.current = el;
      boxRef(el);
      setScrollEl(el?.closest<HTMLElement>("[data-document-scroll]") ?? null);
    },
    [boxRef],
  );
  /* 两个 ref 合成一个回调：大列表只量尺寸、不把 animateRef 挂上去，
   * FLIP 观察器就不会对整网格做布局量测。 */
  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      setListEl(el);
      if (animate) {
        animateRef(el);
      }
    },
    [animate, animateRef, setListEl],
  );

  const width = box?.clientWidth ?? 0;
  const cols = resolveHistoryGridColumns(columns, width);

  const rows = useMemo(() => {
    const out: Array<Array<TaskItem>> = [];
    for (let i = 0; i < items.length; i += cols) {
      out.push(items.slice(i, i + cols));
    }
    return out;
  }, [items, cols]);

  /* 与队列列表同款：必须 render 期读，ref 回调里布局未定会量到 0，
   * 之后不再更新会让 scrollMargin 错位、列表顶部出现一大块空白。 */
  const scrollMargin = listRef.current?.offsetTop ?? 0;
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => estimateHistoryRowHeight(hoverReveal),
    overscan: 3,
    gap: GAP_PX,
    scrollMargin,
  });
  const measured = (scrollEl?.clientHeight ?? 0) > 0 && width > 0;

  const renderCard = (task: TaskItem) => (
    <HistoryTaskCard
      busy={isRowBusy(task.id)}
      hoverReveal={hoverReveal}
      key={task.id}
      onAddToLibrary={onAddToLibrary}
      onCancel={onCancel}
      onCopyForReprint={onCopyForReprint}
      onOpenDetail={onOpenDetail}
      onOpenFolder={onOpenFolder}
      onOpenLog={onOpenLog}
      onRemove={onRemove}
      onRetry={onRetry}
      onToggleSelected={onToggleSelected}
      progress={progressMap[task.id] ?? 0}
      retrying={isRetrying(task.id)}
      selected={isSelected(task.id)}
      task={task}
    />
  );

  const gridStyle = {
    display: "grid",
    gap: GAP_PX,
    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
    /* 悬停收起动作排后卡片高度会变（悬停那张展开、邻卡保持紧凑）；用 items-start
     * 让邻卡不随行高拉伸 —— 否则又会在邻卡底部留出空白（用户反馈）。 */
    ...(hoverReveal ? { alignItems: "start" } : {}),
  } as const;

  if (!measured) {
    /* 未量测（挂载首帧 / 无 ResizeObserver 的 jsdom）时全量渲染：
     * auto 沿用响应式类，固定档直接按偏好铺列（宽度未知，不做收敛）。 */
    return (
      <div
        className={cn(
          columns === "auto" ? "grid grid-cols-1 gap-3 lg:grid-cols-2" : "grid gap-3",
          hoverReveal && "items-start",
        )}
        ref={setRefs}
        style={
          columns === "auto"
            ? undefined
            : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
        }
      >
        {items.map(renderCard)}
      </div>
    );
  }

  return (
    <div
      className="w-full"
      ref={setRefs}
      role="list"
      style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}
    >
      {virtualizer.getVirtualItems().map((vi) => {
        const row = rows[vi.index];
        if (row === undefined) {
          return null;
        }
        return (
          <div
            className={cn(hoverReveal && HOVER_REVEAL_ROW_Z_CLASS)}
            data-index={vi.index}
            key={row[0]?.id ?? vi.key}
            ref={virtualizer.measureElement}
            role="listitem"
            style={{
              ...gridStyle,
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${virtualRowOffset(vi.start, scrollMargin)}px)`,
            }}
          >
            {row.map(renderCard)}
          </div>
        );
      })}
    </div>
  );
});
