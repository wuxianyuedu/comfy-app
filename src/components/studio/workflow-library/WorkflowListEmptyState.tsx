"use client";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";

/** 列表空态：有激活筛选（含搜索/来源/类型/模型）时给「清除全部筛选」；真空库才给导入引导。 */
export const WorkflowListEmptyState = ({
  hasActiveFilters = false,
  localRootsHint,
  onClearFilters,
  onImport,
  onSearchChange,
  search,
}: {
  hasActiveFilters?: boolean | undefined;
  localRootsHint: string | null;
  onClearFilters?: (() => void) | undefined;
  onImport?: (() => void) | undefined;
  onSearchChange: (value: string) => void;
  search: string;
}) => {
  const filteredEmpty = hasActiveFilters || search.trim() !== "";
  const clear = () => {
    if (onClearFilters) {
      onClearFilters();
      return;
    }
    onSearchChange("");
  };

  return (
    <EmptyState
      action={
        filteredEmpty ? (
          <Button onClick={clear} size="sm" variant="outline">
            清除全部筛选
          </Button>
        ) : onImport === undefined ? undefined : (
          <Button onClick={onImport} size="sm" variant="primary-solid">
            导入工作流
          </Button>
        )
      }
      description={
        filteredEmpty
          ? "没有符合当前筛选条件的工作流。可以清除筛选后查看全部。"
          : (localRootsHint ??
            "还没有工作流文件：导入 JSON，或在设置里配置本地工作流目录后自动扫描。")
      }
      minHeightClass="min-h-40"
      title={filteredEmpty ? "没有符合筛选条件的工作流" : "还没有工作流"}
    />
  );
};
