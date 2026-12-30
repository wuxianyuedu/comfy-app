"use client";

/** 项目活动流（ ）：多检出共同制作时，显示最近的保存事件与本地来源时间。 */
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { formatLocalStamp, timeAgo } from "~/lib/time-format";
import { useProjectActivity } from "./hooks/use-project-activity";

const EVENT_LABEL: Record<string, string> = {
  project_content_saved: "保存了剧本 / 角色 / 分镜",
};

const eventLabel = (event: string): string => EVENT_LABEL[event] ?? "其他活动";

export const ProjectActivityPanel = ({ projectId }: { projectId?: string | undefined }) => {
  const { items, loading, error, retry } = useProjectActivity(projectId);
  if (!projectId) {
    return null;
  }
  return (
    <div
      className="border-border flex flex-col gap-1.5 border-l-2 pl-3"
      data-component="project-activity-panel"
    >
      <div className="text-ink-muted text-sm font-medium">最近活动</div>
      {loading ? (
        <div aria-busy="true" className="flex flex-col gap-1.5">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-36" />
        </div>
      ) : error ? (
        <div
          className="border-border bg-surface-1 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs"
          role="alert"
        >
          <span className="text-ink-muted min-w-0 flex-1">{error}</span>
          <Button className="h-7 px-2 text-xs" onClick={retry} variant="ghost">
            重试
          </Button>
        </div>
      ) : items.length === 0 ? (
        <span className="text-ink-faint text-xs">还没有保存记录。</span>
      ) : (
        items.map((item) => (
          <div className="text-ink-faint flex items-center gap-2 text-xs" key={item.id}>
            <span className="text-ink-muted">{eventLabel(item.event)}</span>
            {item.source !== undefined && (
              <span className="text-ink-fainter text-3xs">来源 {item.source}</span>
            )}
            <time dateTime={item.createdAt}>{formatLocalStamp(item.createdAt).slice(0, 16)}</time>
            {timeAgo(item.createdAt) !== null && (
              <span className="text-ink-fainter text-3xs">{timeAgo(item.createdAt)}</span>
            )}
          </div>
        ))
      )}
    </div>
  );
};
