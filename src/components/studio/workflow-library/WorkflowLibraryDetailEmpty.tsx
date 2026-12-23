"use client";

import { MousePointerClick } from "lucide-react";
import { EmptyState } from "~/components/ui/empty-state";

/** 左侧未选中工作流时的详情空态。 */
export const WorkflowLibraryDetailEmpty = () => {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState
        description="详情显示所选工作流的画布预览、参数与操作；在左侧点一条即可打开。"
        icon={MousePointerClick}
        minHeightClass="min-h-0"
        title="未选中工作流"
        variant="panel"
      />
    </div>
  );
};
