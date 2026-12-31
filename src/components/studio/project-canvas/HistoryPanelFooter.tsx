"use client";

import { Button } from "~/components/ui/button";

export const HistoryPanelFooter = ({
  canLoadMore,
  hasMore,
  loadingMore,
  onLoadMore,
  onOpenHistory,
  shownCount,
}: {
  canLoadMore: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onOpenHistory: () => void;
  shownCount: number;
}) => {
  const summary = hasMore
    ? canLoadMore
      ? `已显示最近 ${shownCount} 条，还有更早记录`
      : `仅显示最近 ${shownCount} 条，更早记录请到历史页查看`
    : `已显示 ${shownCount} 条`;
  return (
    <div className="border-border-strong/60 mt-2 flex flex-col items-center gap-1.5 border-t px-3 py-2">
      <p className="text-ink-fainter text-2xs text-center">{summary}</p>
      <div className="flex items-center gap-2">
        {canLoadMore && (
          <Button
            className="text-ink-soft hover:bg-subtle hover:text-ink-bright text-2xs h-auto rounded-lg px-3 py-1.5"
            disabled={loadingMore}
            onClick={onLoadMore}
            variant="outline"
          >
            {loadingMore ? "加载中…" : "加载更多"}
          </Button>
        )}
        <Button
          className="text-ink-muted hover:bg-subtle hover:text-ink-soft text-2xs h-auto rounded-lg px-2 py-1.5"
          onClick={onOpenHistory}
          variant="ghost"
        >
          到历史页查看全部
        </Button>
      </div>
    </div>
  );
};
