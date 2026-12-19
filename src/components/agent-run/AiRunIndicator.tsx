"use client";

import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Pause } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { getRunActivitySnapshot, subscribeRunActivity } from "~/lib/production/run-activity-store";
import { cn } from "~/lib/utils";

const SOURCE_LABEL: Record<string, string> = {
  cli: "CLI",
  mcp: "MCP",
  ui: "界面",
};

function statusText(status: string): string {
  switch (status) {
    case "running": {
      return "AI 正在操作";
    }
    case "awaiting_approval": {
      return "AI 等待确认";
    }
    case "paused": {
      return "AI 已暂停";
    }
    default: {
      return "";
    }
  }
}

/** 全局 AI 运行状态指示器（被动订阅共享快照，不持有 IO）。 */
export const AiRunIndicator = () => {
  const snap = useSyncExternalStore(
    subscribeRunActivity,
    getRunActivitySnapshot,
    getRunActivitySnapshot,
  );
  const router = useRouter();
  const { run } = snap;
  const liveActivity = run.status === "running" ? null : run.liveActivity;
  const visible =
    run.status === "running" ||
    run.status === "awaiting_approval" ||
    run.status === "paused" ||
    liveActivity !== null;

  if (!visible) {
    return null;
  }

  const label = liveActivity ? "AI 正在操作" : statusText(run.status);
  const sourceRaw = run.source ?? liveActivity?.source ?? null;
  const source = sourceRaw ? (SOURCE_LABEL[sourceRaw] ?? sourceRaw) : null;
  const detail =
    run.status === "running"
      ? (run.currentStep?.detail ?? run.currentStep?.label ?? "准备中…")
      : liveActivity
        ? (liveActivity.currentStep.detail ?? liveActivity.currentStep.label)
        : run.status === "awaiting_approval"
          ? "有步骤等待确认"
          : "已暂停，可继续";

  return (
    <Button
      aria-label="查看 AI 执行状态"
      className={cn(
        "bg-panel/95 border-border-subtle hover:bg-surface-raised fixed bottom-10 left-4 z-toast flex h-auto max-w-[min(24rem,calc(100vw-2rem))] items-center gap-2 rounded-full border px-3 py-2 text-left shadow-lg",
      )}
      onClick={() => {
        router.push("/");
      }}
      type="button"
      variant="ghost"
    >
      {run.status === "running" || liveActivity ? (
        <Spinner className="text-brand size-4" data-icon="inline-start" />
      ) : (
        <Pause
          aria-hidden
          className={cn(
            "size-4 shrink-0",
            run.status === "awaiting_approval" && "text-warning",
            run.status === "paused" && "text-ink-faint",
          )}
          data-icon="inline-start"
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="text-ink text-xs font-medium">{label}</span>
        <span className="text-ink-fainter ml-1.5 truncate text-xs">{detail}</span>
      </span>
      {source ? (
        <Badge className="shrink-0 px-1.5 py-0 text-[0.625rem]" variant="secondary">
          {source}
        </Badge>
      ) : null}
    </Button>
  );
};
