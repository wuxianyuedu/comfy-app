"use client";

// 工作流列表头：搜索、两个数据落点的简述、批量选择开关。
// 从 WorkflowLibraryList 拆出（文件与函数长度硬闸）。

import { Search, X } from "lucide-react";

import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { TruncatedText } from "~/components/ui/truncated-text";
import { textHandler } from "~/lib/form-props";
import type { DataLocationId } from "~/lib/data-location/data-locations";

import { formatStorageUsageDetail, type StorageUsage } from "./workflow-library-config";
import { WorkflowBatchToggle } from "./WorkflowBatchBar";

const StorageUsageLine = ({
  hint,
  id,
  label,
  usage,
}: {
  hint: string;
  id: DataLocationId;
  label: string;
  usage: StorageUsage;
}) => {
  /* 列表头只报「这一落点共几个」（#5908）：用途分堆的明细已由树的分组标题
     承担，再抄一遍会让同一份计数在同一屏出现两次。完整明细仍在悬浮说明里。 */
  const summary = usage.total === 0 ? "暂无工作流" : `共 ${String(usage.total)} 个`;
  return (
    <p className="flex min-w-0 items-center gap-1.5">
      <DataLocationBadge hint={hint} id={id} label={label} />
      <Hint label={formatStorageUsageDetail(usage)}>
        <TruncatedText className="text-ink-muted text-2xs min-w-0 flex-1 truncate">
          {summary}
        </TruncatedText>
      </Hint>
    </p>
  );
};

export const WorkflowListHeader = ({
  empty,
  onSearchChange,
  onToggleSelectionMode,
  search,
  selectionMode = false,
  usage,
}: {
  empty: boolean;
  onSearchChange: (value: string) => void;
  onToggleSelectionMode?: (() => void) | undefined;
  search: string;
  selectionMode?: boolean;
  usage: { database: StorageUsage; disk: StorageUsage };
}) => {
  return (
    <div className="border-border-subtle shrink-0 border-b p-3">
      <div className="relative">
        <Search className="text-ink-fainter pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
        <Input
          className="border-border bg-subtle text-ink-bright placeholder:text-ink-fainter focus-visible:border-primary-500/40 h-8 w-full rounded-lg border pr-8 pl-8 text-xs"
          onChange={textHandler(onSearchChange)}
          placeholder="搜索名称、模型、路径、模式…"
          type="text"
          value={search}
        />
        {search !== "" && (
          <Button
            aria-label="清空搜索"
            className="text-ink-fainter hover:text-ink-bright absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md"
            onClick={() => {
              onSearchChange("");
            }}
            size="icon-xs"
            variant="ghost"
          >
            <X className="size-3.5" data-icon="inline-start" />
          </Button>
        )}
      </div>
      {/* 两条落点徽标 + 批量选择收成一行（#6560）：此前竖排三行、每行都很短，中间与下方
          大片留白。徽标并排、批量选择 ml-auto 顶到右侧；窄栏下 flex-wrap 自然回落。 */}
      <div
        className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1"
        data-testid="workflow-header-meta-row"
      >
        <StorageUsageLine
          hint="磁盘：ComfyUI workflows 目录里实际有几个工作流文件就显示几个，与是否已导入无关（已导入的在「数据库」里也各计一份）。"
          id="workflow-library-disk"
          label="磁盘"
          usage={usage.disk}
        />
        <StorageUsageLine
          hint="数据库：库里全部工作流记录——从本地磁盘导入的 + 官方内置 + 云端同步，都落在 workflowTemplate 表。"
          id="workflow-library-db"
          label="数据库"
          usage={usage.database}
        />
        {!empty && onToggleSelectionMode !== undefined && (
          <span className="ml-auto">
            <WorkflowBatchToggle onToggle={onToggleSelectionMode} selectionMode={selectionMode} />
          </span>
        )}
      </div>
    </div>
  );
};
