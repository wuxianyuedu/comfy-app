"use client";

// 队列与运行 · **总览区**（#6471 从 `QueueMonitorParts` 拆出）：分区标题、读数瓦片、
// 今日完成 / 失败两张卡、状态 chips 与搜索框。行与运行详情在同族另两份。

import { useCallback, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Activity, AlertCircle, CheckCircle2, ListOrdered, Search, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { isKeyIn } from "~/lib/keyboard";

import type { QueueStats, QueueStatusFilter } from "./queue-monitor-config";
import { QUEUE_STATUS_FILTER_OPTIONS } from "./queue-monitor-config";

/** 分区标题（h2）。图标是装饰，读屏靠文字本身。 */
export const SectionHeading = ({ id, children }: { children: ReactNode; id: string }) => {
  return (
    <h2
      className="text-ink-soft mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide"
      id={id}
    >
      <Activity aria-hidden className="size-3.5" />
      {children}
    </h2>
  );
};

export const QueueOverview = ({
  hasMore,
  loadedCount,
  loadingMore,
  matchedCount,
  onClearToday,
  onLoadMore,
  onSearchChange,
  onStatusChange,
  onTodayFilter,
  search,
  stats,
  statusFilter,
  todayOnly,
  total,
}: {
  hasMore: boolean;
  loadedCount: number;
  loadingMore: boolean;
  matchedCount: number;
  onClearToday: () => void;
  onLoadMore: () => void;
  onSearchChange: (value: string) => void;
  onStatusChange: (value: QueueStatusFilter) => void;
  onTodayFilter: (filter: "succeeded" | "failed") => void;
  search: string;
  stats: QueueStats;
  statusFilter: QueueStatusFilter;
  todayOnly: boolean;
  total: number | null;
}) => {
  const metrics = [
    {
      chip: "bg-info/10 text-info-strong",
      filter: "running" as const,
      icon: Activity,
      label: "运行中",
      title: "当前运行中的任务数（全量）",
      value: stats.running,
    },
    {
      chip: "bg-warning/10 text-warning-strong",
      filter: "queued" as const,
      icon: ListOrdered,
      label: "排队中",
      title: "当前排队中的任务数（全量）",
      value: stats.queued,
    },
    {
      chip: "bg-success/10 text-success-strong",
      filter: "succeeded" as const,
      icon: CheckCircle2,
      label: "今日完成",
      title: "今日完成的任务数（从今日 0 点起统计）",
      value: stats.succeededToday,
    },
    {
      chip: "bg-destructive/10 text-danger-strong",
      filter: "failed" as const,
      icon: AlertCircle,
      label: "今日失败",
      title: "今日失败的任务数（从今日 0 点起统计，不含取消）",
      value: stats.failedToday,
    },
  ] as const;
  const radioGroupRef = useRef<HTMLDivElement | null>(null);
  const selectedIndex = Math.max(
    0,
    QUEUE_STATUS_FILTER_OPTIONS.findIndex((option) => option.value === statusFilter),
  );
  const moveRadio = useCallback(
    (nextIndex: number) => {
      const option = QUEUE_STATUS_FILTER_OPTIONS[nextIndex];
      if (!option) {
        return;
      }
      onStatusChange(option.value);
      const radios = radioGroupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
      radios?.[nextIndex]?.focus();
    },
    [onStatusChange],
  );
  const onRadioKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      const last = QUEUE_STATUS_FILTER_OPTIONS.length - 1;
      if (isKeyIn(event.key, ["ArrowRight", "ArrowDown"])) {
        event.preventDefault();
        moveRadio(index >= last ? 0 : index + 1);
        return;
      }
      if (isKeyIn(event.key, ["ArrowLeft", "ArrowUp"])) {
        event.preventDefault();
        moveRadio(index <= 0 ? last : index - 1);
        return;
      }
      if (isKeyIn(event.key, ["Home"])) {
        event.preventDefault();
        moveRadio(0);
        return;
      }
      if (isKeyIn(event.key, ["End"])) {
        event.preventDefault();
        moveRadio(last);
      }
    },
    [moveRadio],
  );
  const trimmedSearch = search.trim();
  const totalLabel =
    total === null ? `已加载 ${loadedCount} 条` : `已加载 ${loadedCount} / ${total} 条`;
  const unmatchedLoaded = total === null ? 0 : Math.max(0, total - loadedCount);
  return (
    <>
      <div className="border-border bg-card flex flex-col gap-3 rounded-2xl border p-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <FieldLabel className="sr-only" htmlFor="queue-search">
              搜索已加载的任务
            </FieldLabel>
            <Search
              aria-hidden
              className="text-ink-faint pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            />
            <Input
              aria-describedby="queue-search-scope"
              className="bg-surface-1 pl-9"
              id="queue-search"
              onChange={(event) => {
                onSearchChange(event.currentTarget.value);
              }}
              placeholder={`搜索已加载任务（${totalLabel}）：工作流、提示词、模型或任务 ID`}
              type="search"
              value={search}
            />
          </div>
          <div
            aria-label="按任务状态筛选"
            className="flex flex-wrap gap-1.5"
            ref={radioGroupRef}
            role="radiogroup"
          >
            {QUEUE_STATUS_FILTER_OPTIONS.map((option, index) => {
              const selected = statusFilter === option.value;
              const fallbackIndex =
                statusFilter === "active" || statusFilter === "terminal" ? 0 : selectedIndex;
              return (
                <SelectChip
                  key={option.value}
                  onClick={() => {
                    onStatusChange(option.value);
                  }}
                  onKeyDown={(event) => {
                    onRadioKeyDown(event, index);
                  }}
                  selected={selected}
                  shape="segment"
                  tabIndex={selected || index === fallbackIndex ? 0 : -1}
                >
                  {option.label}
                </SelectChip>
              );
            })}
          </div>
        </div>
        {todayOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              aria-label="清除今日范围"
              className="text-2xs rounded-full px-2.5"
              onClick={onClearToday}
              size="xs"
              variant="outline"
            >
              仅看今日
              <X aria-hidden className="size-3" data-icon="inline-end" />
            </Button>
            <span className="text-ink-faint text-2xs">
              时间范围：今日 0 点起（来自「今日完成 / 今日失败」卡）
            </span>
          </div>
        )}
        <p className="text-ink-faint text-xs" id="queue-search-scope" role="status">
          {trimmedSearch === ""
            ? `搜索范围：${totalLabel}${todayOnly ? "（仅今日）" : ""}。搜索只匹配已加载任务；未加载任务请先加载更多。`
            : `已加载任务中匹配 ${matchedCount} 条（${totalLabel}${todayOnly ? "，仅今日" : ""}）${hasMore ? `；还有未加载任务${unmatchedLoaded > 0 ? ` ${unmatchedLoaded} 条` : ""}，可加载后再搜` : ""}`}
        </p>
        {trimmedSearch !== "" && matchedCount === 0 && hasMore ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-ink-muted text-xs">
              当前已加载范围内未命中，可能在未加载任务中。
            </span>
            <Button
              className="rounded-lg px-2.5"
              disabled={loadingMore}
              onClick={onLoadMore}
              size="xs"
              variant="outline"
            >
              {loadingMore ? "加载中…" : "加载更多后再搜索"}
            </Button>
          </div>
        ) : null}
      </div>

      <div aria-label="队列概览" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {metrics.map(({ chip, filter, icon: Icon, label, title, value }) => {
          const isTodayCard = filter === "succeeded" || filter === "failed";
          const selected = statusFilter === filter && (!isTodayCard || todayOnly);
          const card = (
            <Button
              aria-label={
                isTodayCard
                  ? `${String(value)} ${label}，${selected ? "当前筛选（仅今日）" : "点击筛选今日"}`
                  : `${String(value)} ${label}，${selected ? "当前筛选" : "点击筛选"}`
              }
              className={`border-border bg-card flex h-auto items-center justify-start gap-3.5 rounded-2xl border p-4 text-left font-normal transition-colors ${selected ? "u-selection-tone border-transparent" : "hover:border-border-strong hover:bg-card"}`}
              key={label}
              onClick={() => {
                if (isTodayCard) {
                  onTodayFilter(filter);
                  return;
                }
                onStatusChange(filter);
              }}
              variant="ghost"
            >
              <span
                className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${chip}`}
              >
                <Icon aria-hidden className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="text-ink-bright block text-xl leading-none font-bold tabular-nums">
                  {String(value)}
                </span>
                <span className="text-ink-faint mt-1 block text-xs">{label}</span>
              </span>
            </Button>
          );
          return (
            <Hint key={label} label={title}>
              {card}
            </Hint>
          );
        })}
      </div>
    </>
  );
};
