"use client";

import { Skeleton } from "~/components/ui/skeleton";

export const CharacterLoadingSkeleton = () => (
  /* 加载态与真实两列布局同形（相关记录 P2）：3:4 立绘占位 + 右侧标题 / 三行 /
     两枚按钮占位，不再「副标题加载中 + 空正文」一稿两用。 */
  <div className="flex gap-4">
    <div className="flex w-56 shrink-0 flex-col gap-2">
      <Skeleton className="bg-muted aspect-3/4 w-full rounded-lg" />
      <Skeleton className="bg-muted h-3 w-1/2" />
    </div>
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <Skeleton className="bg-muted h-4 w-2/3" />
      <Skeleton className="bg-muted h-3 w-full" />
      <Skeleton className="bg-muted h-3 w-5/6" />
      <div className="mt-auto flex gap-2">
        <Skeleton className="bg-muted h-8 w-24 rounded-lg" />
        <Skeleton className="bg-muted h-8 w-20 rounded-lg" />
      </div>
    </div>
  </div>
);
