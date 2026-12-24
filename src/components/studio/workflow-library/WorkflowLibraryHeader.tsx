"use client";

// 页头：标题 + 筛选下拉（来源 / 类型 / 模型）+ 排序，右侧另起一组动作（管理模型 / 漫剧包 / 导入 / 自定义节点）。
//
// **水平布局**（ISSUE #716）：各段 `shrink-0`（可点目标不许压扁，规范 03 §3.8.1），
// 排不下时整组换行（根容器 `flex-wrap`）。筛选组单独包一层 `flex-nowrap`，
// 组内换行会让「来源 / 类型 / 模型」落在三行、动作组跟错位。

import { ArrowUpDown, FolderInput, Sparkles, Tag } from "lucide-react";

import { pageHeaderTitle } from "../panels/NavItems.tsx";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { SelectMenu } from "~/components/ui/select-menu";
import { CustomNodesSettings } from "./CustomNodesSettings";
import { WorkflowLibraryFilters } from "./WorkflowLibraryFilters";
import {
  HEADER_ACTION_OUTLINE_BTN,
  type SortBy,
  type WorkflowSource,
  type WorkflowTypeCategory,
} from "./workflow-library-config";
import type { ModelTagCount } from "./WorkflowLibraryFilters";

type WorkflowLibraryHeaderProps = {
  modelFilter: string;
  modelTags: Array<ModelTagCount>;
  onManageModels: () => void;
  onModelFilterChange: (v: string) => void;
  onSortByChange: (v: SortBy) => void;
  onSortDirToggle: () => void;
  onSourceFiltersChange: (v: Array<WorkflowSource>) => void;
  onToggleAnimePack: () => void;
  onToggleImport: () => void;
  onTypeFiltersChange: (v: Array<WorkflowTypeCategory>) => void;
  sortBy: SortBy;
  sortDir: "asc" | "desc";
  sourceCounts: { all: number; cloud: number; disk: number; official: number };
  sourceFilters: ReadonlyArray<WorkflowSource>;
  typeCounts: { all: number; audio: number; image: number; video: number };
  typeFilters: ReadonlyArray<WorkflowTypeCategory>;
};

const SORT_OPTIONS: Array<SortBy> = [
  "createdAt",
  "updatedAt",
  "recentRun",
  "name",
  "source",
  "taskType",
];
const SORT_LABELS: Record<SortBy, string> = {
  createdAt: "创建时间",
  updatedAt: "更新时间",
  recentRun: "最近运行",
  name: "名称",
  source: "来源",
  taskType: "模式",
};

function isSortBy(value: string): value is SortBy {
  return Object.hasOwn(SORT_LABELS, value);
}

export const WorkflowLibraryHeader = ({
  onToggleAnimePack,
  onToggleImport,
  sourceFilters,
  onSourceFiltersChange,
  sourceCounts,
  typeFilters,
  onTypeFiltersChange,
  typeCounts,
  modelFilter,
  onModelFilterChange,
  modelTags,
  onManageModels,
  sortBy,
  sortDir,
  onSortByChange,
  onSortDirToggle,
}: WorkflowLibraryHeaderProps) => {
  return (
    <div className="border-border-subtle flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-5 py-2.5">
      {/* 屏名退到 `sr-only`，视觉上不再占这一行（ISSUE #1847 / #1693）：
          顶栏（`TopBar`）与页签常驻已写着「工作流库」，屏内再写一遍是同一个名字
          出现两次 —— 读者什么都没多知道，标题区却实打实吃掉一整行。
          名字仍从注册表取（`pageHeaderTitle`），不在这里另写一份字面量；
          `sr-only` 也保证读屏仍能按 `h1` 跳转（「别占空间」≠「没有标题」）。 */}
      <h1 className="sr-only">{pageHeaderTitle("workflows")}</h1>

      {/* 紧凑筛选下拉：紧跟标题右侧，组内不换行（三个下拉是一组，拆行会错位） */}
      <div
        className="flex shrink-0 flex-nowrap items-center gap-2"
        data-testid="workflow-library-header-filters"
      >
        <WorkflowLibraryFilters
          modelFilter={modelFilter}
          modelTags={modelTags}
          onModelFilterChange={onModelFilterChange}
          onSourceFiltersChange={onSourceFiltersChange}
          onTypeFiltersChange={onTypeFiltersChange}
          sourceCounts={sourceCounts}
          sourceFilters={sourceFilters}
          typeCounts={typeCounts}
          typeFilters={typeFilters}
        />
        {/* 排序 + 方向是一组（#5908）：收进同一枚浅底胶囊，不再两枚描边按钮
            与筛选下拉抢同一档视觉权重。 */}
        <div className="border-border-subtle bg-subtle flex shrink-0 items-center gap-0.5 rounded-full border p-0.5">
          <SelectMenu
            aria-label="工作流排序方式"
            className="w-auto min-w-24 shrink-0 gap-x-1 rounded-full border-0 bg-transparent px-2.5 py-1 text-xs shadow-none"
            labels={Object.fromEntries(SORT_OPTIONS.map((key) => [key, SORT_LABELS[key]]))}
            onChange={(v) => {
              if (isSortBy(v)) {
                onSortByChange(v);
              }
            }}
            options={SORT_OPTIONS}
            popoverMinWidth={140}
            value={sortBy}
          />
          <Button
            aria-label={sortDir === "asc" ? "升序（点击切换为降序）" : "降序（点击切换为升序）"}
            className="text-ink-muted hover:text-ink hover:bg-surface-1 h-auto shrink-0 rounded-full px-2 py-1 text-xs"
            onClick={onSortDirToggle}
            variant="ghost"
          >
            <ArrowUpDown aria-hidden="true" data-icon="inline-start" size={13} />
            <span className="ml-1">{sortDir === "asc" ? "升序" : "降序"}</span>
          </Button>
        </div>
      </div>

      <div className="border-border-subtle ml-auto flex shrink-0 flex-wrap items-center gap-2 border-l pl-3">
        {/* 导入相关是次一级动作（#5908）：主按钮保留描边，其余两枚降为幽灵档，
            不与筛选 / 排序争夺注意力。 */}
        <Button
          className="text-ink-muted hover:text-ink h-auto shrink-0 rounded-full px-2.5 py-1 text-xs"
          onClick={onToggleAnimePack}
          variant="ghost"
        >
          <Sparkles data-icon="inline-start" size={13} />
          漫剧工作流包
        </Button>
        <Button className={HEADER_ACTION_OUTLINE_BTN} onClick={onToggleImport} variant="outline">
          <FolderInput data-icon="inline-start" size={13} />
          导入工作流
        </Button>
        <Hint label="管理模型标签库">
          <Button
            className="text-ink-muted hover:text-ink h-auto shrink-0 gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
            onClick={onManageModels}
            variant="ghost"
          >
            <Tag data-icon="inline-start" size={13} />
            管理模型
          </Button>
        </Hint>
        <CustomNodesSettings tone="quiet" />
      </div>
    </div>
  );
};
