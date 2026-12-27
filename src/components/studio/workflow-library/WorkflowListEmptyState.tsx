"use client";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";

/** 列表空态（#6104）：搜索无结果给「清空搜索条件」，真空库给「导入工作流」；抽成子组件守住 400 行闸。 */
export const WorkflowListEmptyState = ({
  localRootsHint,
  onImport,
  onSearchChange,
  search,
}: {
  localRootsHint: string | null;
  onImport?: (() => void) | undefined;
  onSearchChange: (value: string) => void;
  search: string;
}) => {
  return (
    <EmptyState
      action={
        search ? (
          <Button
            onClick={() => {
              onSearchChange("");
            }}
            size="sm"
            variant="outline"
          >
            清空搜索条件
          </Button>
        ) : onImport === undefined ? undefined : (
          <Button onClick={onImport} size="sm" variant="primary-solid">
            导入工作流
          </Button>
        )
      }
      description={
        search
          ? "没有名称或文件名匹配当前关键词的工作流。"
          : (localRootsHint ??
            "还没有工作流文件：导入 JSON，或在设置里配置本地工作流目录后自动扫描。")
      }
      minHeightClass="min-h-40"
      title={search ? "未找到匹配的工作流" : "还没有工作流"}
    />
  );
};
