"use client";

// 三级筛选（来源 / 类型 / 模型标签）的紧凑下拉版，由页头标题右侧统一收纳；
// 计数以徽标并入选项行，「管理模型」是模型下拉的固定末项。
//
// **来源 / 类型是多选**（#6534）：下拉里每项一个 checkbox，只显示勾选集合；默认全勾 = 全部。
// **模型标签仍是单选**（选一个标签）。
//
// **这一组必须排成一行**（ISSUE #716）：组内 `flex-nowrap`、每项 `shrink-0`；
// 此前 `flex-wrap` + `w-auto` 在窄宽度下会折成竖列、页头吃掉三行。

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { MultiSelectMenu } from "~/components/ui/multi-select-menu";
import { SelectMenu } from "~/components/ui/select-menu";
import {
  type SourceCounts,
  type TypeCounts,
  type WorkflowSource,
  type WorkflowTypeCategory,
  WORKFLOW_SOURCES,
  WORKFLOW_TYPE_CATEGORIES,
} from "./workflow-library-config";

export type ModelTagCount = {
  count: number;
  id: string;
  name: string;
};

type WorkflowLibraryFiltersProps = {
  modelFilter: string;
  modelTags: Array<ModelTagCount>;
  onManageModels: () => void;
  onModelFilterChange: (v: string) => void;
  onSourceFiltersChange: (v: Array<WorkflowSource>) => void;
  onTypeFiltersChange: (v: Array<WorkflowTypeCategory>) => void;
  sourceCounts: SourceCounts;
  sourceFilters: ReadonlyArray<WorkflowSource>;
  typeCounts: TypeCounts;
  typeFilters: ReadonlyArray<WorkflowTypeCategory>;
};

const SOURCE_LABELS: Record<WorkflowSource, string> = {
  disk: "磁盘工作流",
  official: "官方工作流",
  cloud: "云端工作流",
};
const TYPE_LABELS: Record<WorkflowTypeCategory, string> = {
  image: "图像",
  video: "视频",
  audio: "音频",
};

const isSource = (value: string): value is WorkflowSource =>
  (WORKFLOW_SOURCES as ReadonlyArray<string>).includes(value);
const isType = (value: string): value is WorkflowTypeCategory =>
  (WORKFLOW_TYPE_CATEGORIES as ReadonlyArray<string>).includes(value);

/* 稳定引用（§5225 G 档：不在渲染期现建 options 数组）；计数走 counts 映射。 */
const SOURCE_OPTIONS = WORKFLOW_SOURCES.map((key) => ({ label: SOURCE_LABELS[key], value: key }));
const TYPE_OPTIONS = WORKFLOW_TYPE_CATEGORIES.map((key) => ({
  label: TYPE_LABELS[key],
  value: key,
}));

/**
 * 筛选触发按钮的统一样式：`w-auto` + `min-w`（选项文案长短不同，固定宽度会
 * 截掉长文案或给短文案留白）。`shrink-0` 是硬要求（规范 03 §3.8.1），排不下
 * 由外层整组换行，不许把控件压扁。
 */
const TRIGGER_CLS = "w-auto min-w-28 shrink-0";

export const WorkflowLibraryFilters = ({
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
}: WorkflowLibraryFiltersProps) => {
  return (
    <div className="flex flex-nowrap items-center gap-2" data-testid="workflow-library-filter-row">
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选工作流"
        className={TRIGGER_CLS}
        counts={{
          cloud: sourceCounts.cloud,
          disk: sourceCounts.disk,
          official: sourceCounts.official,
        }}
        onChange={(next) => {
          onSourceFiltersChange(next.filter(isSource));
        }}
        options={SOURCE_OPTIONS}
        popoverMinWidth={170}
        selected={sourceFilters}
      />

      <MultiSelectMenu
        allLabel="全部类型"
        aria-label="按任务类型筛选工作流"
        className={TRIGGER_CLS}
        counts={{ audio: typeCounts.audio, image: typeCounts.image, video: typeCounts.video }}
        onChange={(next) => {
          onTypeFiltersChange(next.filter(isType));
        }}
        options={TYPE_OPTIONS}
        popoverMinWidth={150}
        selected={typeFilters}
      />

      <SelectMenu
        aria-label="按模型筛选工作流"
        className={TRIGGER_CLS}
        labels={{
          all: (
            <span className="flex items-center justify-between gap-2">
              <span>全部模型</span>
              <span className="bg-surface-2 text-ink-faint text-2xs ml-2 shrink-0 rounded-full px-1.5 tabular-nums">
                {modelTags.reduce((sum, tag) => sum + tag.count, 0)}
              </span>
            </span>
          ),
          ...Object.fromEntries(
            modelTags.map((tag) => [
              tag.name,
              <span className="flex items-center justify-between gap-2" key={tag.id}>
                <span>{tag.name}</span>
                <span className="bg-surface-2 text-ink-faint text-2xs ml-2 shrink-0 rounded-full px-1.5 tabular-nums">
                  {tag.count}
                </span>
              </span>,
            ]),
          ),
        }}
        onChange={(v) => {
          onModelFilterChange(v);
        }}
        options={["all", ...modelTags.map((tag) => tag.name)]}
        placeholder="全部模型"
        popoverMinWidth={160}
        value={modelFilter}
      />

      <Hint label="管理模型标签库">
        <Button
          className="text-ink-muted hover:text-ink h-auto shrink-0 gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap"
          onClick={onManageModels}
          variant="ghost"
        >
          <Icon className="size-3.5" data-icon="inline-start" name="tag" />
          管理模型
        </Button>
      </Hint>
    </div>
  );
};
