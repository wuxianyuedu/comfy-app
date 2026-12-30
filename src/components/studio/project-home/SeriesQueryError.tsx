"use client";

import { Button } from "~/components/ui/button";
import type { SeriesQueryState } from "./hooks/use-series-organizer";

/** 系列组织者查询失败提示：保留错误文案并提供原地重试。 */
export const SeriesQueryError = ({ state }: { state: SeriesQueryState }) => {
  if (state.error === null) {
    return null;
  }
  return (
    <div
      className="border-border bg-surface-1 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs"
      role="alert"
    >
      <span className="text-ink-muted min-w-0 flex-1">{state.error}</span>
      <Button className="h-7 px-2 text-xs" onClick={state.retry} variant="ghost">
        重试
      </Button>
    </div>
  );
};
