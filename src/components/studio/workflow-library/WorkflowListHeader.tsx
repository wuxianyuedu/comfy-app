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

function StorageUsageLine({ id, usage }: { id: DataLocationId; usage: StorageUsage }) {
  /* 列表头只报「这一落点共几个」（#5908）：用途分堆的明细已由树的分组标题
     承担，再抄一遍会让同一份计数在同一屏出现两次。完整明细仍在悬浮说明里。 */
  const summary = usage.total === 0 ? "暂无工作流" : `共 ${String(usage.total)} 个`;
  return (
    <p className="flex min-w-0 items-center gap-1.5">
      <DataLocationBadge id={id} />
      <Hint label={formatStorageUsageDetail(usage)}>
        <TruncatedText className="text-muted-foreground text-2xs min-w-0 flex-1 truncate">
          {summary}
        </TruncatedText>
      </Hint>
    </p>
  );
}

export function WorkflowListHeader({
  empty,
  onSearchChange,
  onToggleSelectionMode,
  search,
  selectionMode = false,
  usage,
}: {
  empty: boolean;
  onSearchChange: (value: string) => void;
  onToggleSelectionMode?: () => void;
  search: string;
  selectionMode?: boolean;
  usage: { database: StorageUsage; disk: StorageUsage };
}) {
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
            className="text-ink-fainter hover:text-ink-bright absolute top-1/2 right-1.5 size-6 -translate-y-1/2 rounded-md p-0"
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
      <div className="mt-2 flex flex-col gap-1">
        <StorageUsageLine id="workflow-library-disk" usage={usage.disk} />
        <StorageUsageLine id="workflow-library-db" usage={usage.database} />
      </div>
      {!empty && onToggleSelectionMode !== undefined && (
        <WorkflowBatchToggle onToggle={onToggleSelectionMode} selectionMode={selectionMode} />
      )}
    </div>
  );
}
