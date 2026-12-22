"use client";

// 角色网格分页（#5814）：一次只渲染一页卡片；筛选变化时调用方把 page 归零。
// 与同目录 `CharacterBulkBar` 不合并的理由见那一侧文件头（只共用「一排 xs 按钮」的形态）。
import { Button } from "~/components/ui/button";

export const CharacterPager = ({
  onNext,
  onPrev,
  page,
  pageCount,
  pageSize,
  total,
}: {
  onNext: () => void;
  onPrev: () => void;
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
}) => {
  if (pageCount <= 1) {
    return null;
  }
  return (
    <div className="mt-4 flex items-center justify-center gap-2">
      <Button disabled={page === 0} onClick={onPrev} size="xs" type="button" variant="outline">
        上一页
      </Button>
      <span aria-live="polite" className="text-ink-faint text-xs" role="status">
        第 {page + 1} / {pageCount} 页 · 每页 {pageSize} 个 · 共 {total} 个角色
      </span>
      <Button
        disabled={page >= pageCount - 1}
        onClick={onNext}
        size="xs"
        type="button"
        variant="outline"
      >
        下一页
      </Button>
    </div>
  );
};
