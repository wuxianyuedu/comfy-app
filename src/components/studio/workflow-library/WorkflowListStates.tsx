"use client";

// 工作流库左栏的「非正常态」渲染（#6471 从 WorkflowLibraryList 拆出，过函数长度硬闸）：
// 加载中 → 骨架；超时 → 可重试 + 日志指引；查询失败 → 失败态；确实没有 → 引导导入。
// 三态必须可区分（规范 10.5）：「加载没拿到数据」与「真的没有」不能长得一样。

import { AlertTriangle } from "lucide-react";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { WorkflowListEmptyState } from "./WorkflowListEmptyState";

export const WorkflowListStates = ({
  hasActiveFilters = false,
  loadError = null,
  loading = false,
  localRootsHint = null,
  onClearFilters,
  onImport,
  onRefresh,
  onSearchChange,
  search,
  stalled = false,
}: {
  hasActiveFilters?: boolean | undefined;
  loadError?: string | null;
  loading?: boolean;
  localRootsHint?: string | null;
  onClearFilters?: (() => void) | undefined;
  onImport?: (() => void) | undefined;
  onRefresh?: (() => void) | undefined;
  onSearchChange: (value: string) => void;
  search: string;
  stalled?: boolean;
}) => {
  if (loading) {
    return (
      <ul aria-label="正在加载工作流列表" className="flex flex-col gap-1">
        {[1, 2, 3, 4, 5, 6, 7].map((row) => (
          <li
            className="border-border-subtle bg-subtle rounded-lg border px-2 py-2"
            key={`skeleton-${row}`}
          >
            <div className="bg-border-strong h-3 w-2/3 rounded" />
            <div className="bg-border mt-1.5 h-2.5 w-1/3 rounded" />
          </li>
        ))}
      </ul>
    );
  }
  if (stalled) {
    return (
      <EmptyState
        action={
          <Button
            className="border-border text-ink-muted hover:bg-subtle text-2xs h-auto rounded-lg px-3 py-1"
            onClick={onRefresh}
            size="sm"
            variant="outline"
          >
            重试
          </Button>
        }
        description={
          <>
            应用服务可能在编译或重启。可稍候重试；若持续如此，按
            <kbd className="border-border rounded border px-1 font-mono">Ctrl+Shift+L</kbd>
            打开日志面板查看具体原因。
          </>
        }
        icon={AlertTriangle}
        minHeightClass="min-h-40"
        role="alert"
        title="工作流列表还没返回"
        variant="error"
      />
    );
  }
  if (loadError) {
    return (
      <EmptyState
        action={
          <Button
            className="border-border text-ink-muted hover:bg-subtle text-2xs h-auto rounded-lg px-3 py-1"
            onClick={onRefresh}
            size="sm"
            variant="outline"
          >
            重试
          </Button>
        }
        description={loadError}
        icon={AlertTriangle}
        minHeightClass="min-h-40"
        role="alert"
        title="工作流列表加载失败"
        variant="error"
      />
    );
  }
  return (
    <WorkflowListEmptyState
      hasActiveFilters={hasActiveFilters}
      localRootsHint={localRootsHint}
      onClearFilters={onClearFilters}
      onImport={onImport}
      onSearchChange={onSearchChange}
      search={search}
    />
  );
};
