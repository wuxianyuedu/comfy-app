"use client";

// ── 历史列表的关键词 / 项目 / 媒体 / 日期筛选条（#5706）──────────────────
// 从 HistoryList 拆出的展示层（§12.13：HistoryList 越过函数长度硬闸）。
// 只读 controller 的筛选字段，不自己取数。

import { useMemo } from "react";
import { Search } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SelectMenu } from "~/components/ui/select-menu";
import type { HistoryDateRange, HistoryMediaFilter } from "./history-types";
import type { HistoryListController } from "./hooks/use-history-list";

const DATE_RANGE_LABELS: Record<HistoryDateRange, string> = {
  all: "全部时间",
  "7d": "近 7 天",
  "30d": "近 30 天",
  today: "今天",
};

const MEDIA_FILTER_LABELS: Record<HistoryMediaFilter, string> = {
  all: "全部媒体",
  audio: "音频",
  image: "图片",
  video: "视频",
};

function isMediaFilter(value: string): value is HistoryMediaFilter {
  return value === "all" || value === "image" || value === "video" || value === "audio";
}

function isDateRange(value: string): value is HistoryDateRange {
  return Object.hasOwn(DATE_RANGE_LABELS, value);
}

export const HistoryFilterBar = ({ c }: { c: HistoryListController }) => {
  const projectLabels = useMemo(() => {
    const labels: Record<string, string> = { all: "全部项目" };
    for (const project of c.projects) {
      labels[project.id] = project.name;
    }
    return labels;
  }, [c.projects]);

  return (
    /* 五个筛选条件服务端组合（状态与关键词 / 项目 / 日期进 SQL，媒体在服务端
       按应用层判据迭代补页）；关键词输入实时受控、查询吃 250ms 防抖。 */
    <div aria-label="搜索与筛选历史记录" className="flex flex-wrap items-center gap-2" role="group">
      <div className="relative w-56 max-w-full">
        <Search
          aria-hidden
          className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
        />
        <Input
          aria-label="搜索历史记录"
          className="h-8 pl-8 text-xs"
          onChange={(event) => {
            c.setKeyword(event.target.value);
          }}
          placeholder="搜索提示词、模型、工作流…"
          value={c.keyword}
        />
      </div>
      {c.projects.length > 0 && (
        <SelectMenu
          aria-label="按项目筛选"
          className="text-xs"
          labels={projectLabels}
          onChange={(value) => {
            c.setProjectFilter(value === "all" ? "" : value);
          }}
          options={["all", ...c.projects.map((project) => project.id)]}
          value={c.projectFilter === "" ? "all" : c.projectFilter}
        />
      )}
      <SelectMenu
        aria-label="按媒体类型筛选"
        className="text-xs"
        labels={MEDIA_FILTER_LABELS}
        onChange={(value) => {
          if (isMediaFilter(value)) {
            c.setMediaFilter(value);
          }
        }}
        options={["all", "image", "video", "audio"]}
        value={c.mediaFilter}
      />
      <SelectMenu
        aria-label="按日期范围筛选"
        className="text-xs"
        labels={DATE_RANGE_LABELS}
        onChange={(value) => {
          if (isDateRange(value)) {
            c.setDateRange(value);
          }
        }}
        options={["all", "today", "7d", "30d"]}
        value={c.dateRange}
      />
      {c.hasActiveFilters && (
        <Button
          className="text-ink-faint hover:text-ink-bright h-8 rounded-lg px-2.5 text-xs"
          onClick={c.clearFilters}
          size="xs"
          type="button"
          variant="ghost"
        >
          清除筛选
        </Button>
      )}
    </div>
  );
};
