"use client";

// ── 队列/执行总控浮窗（ISSUE #5677）────────────────────────────────────
// 右下角常驻入口：按钮显示队列状态与 CPU 占用，点开看执行/排队详情和系统资源。
// 队列订阅 comfy-queue-store，资源订阅 comfy-stats-store —— 两者都是既有单点轮询，
// 视图层不新增请求。

import { Activity, ListOrdered } from "lucide-react";

import { Hint } from "~/components/ui/hint";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { StatusDot } from "~/components/ui/status-dot";
import {
  selectVisibleResourceMetrics,
  STALE_RESOURCE_NOTE,
} from "~/components/studio/comfy-resource-metrics";
import {
  useComfyReadiness,
  type ComfyStatusViewModel,
} from "~/components/studio/hooks/use-comfy-readiness";
import { displayValue } from "~/lib/display-value";
import { fmtBytes } from "~/lib/format-bytes";
import { comfyQueueNotice, useComfyQueue, type ComfyQueueView } from "../hooks/use-comfy-queue";
import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";

type ButtonState = {
  label: string;
  tone: "idle" | "active" | "queued";
};

function buttonState(view: ComfyQueueView): ButtonState {
  if (view.running !== null) {
    const waiting = view.queued + view.comfy.pending;
    return {
      label: waiting > 0 ? `运行中 · 排队 ${waiting}` : "运行中",
      tone: "active",
    };
  }
  const waiting = view.queued + view.comfy.pending;
  if (waiting > 0) {
    return { label: `排队 ${waiting}`, tone: "queued" };
  }
  return { label: "空闲", tone: "idle" };
}

function DetailLines({ view }: { view: ComfyQueueView }) {
  const notice = comfyQueueNotice(view);
  const waiting = view.queued + view.comfy.pending;
  const lines =
    notice?.title.split("\n") ??
    (view.online
      ? ["当前没有正在执行或排队中的任务。"]
      : ["ComfyUI 未运行，当前没有可读取的执行队列。"]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-ink-bright text-sm font-medium">执行总控</span>
        <span className="text-ink-faint text-2xs tabular-nums">
          {view.online ? "ComfyUI 在线" : "ComfyUI 离线"}
        </span>
      </div>

      <div className="text-2xs flex flex-wrap gap-2 tabular-nums">
        <span className="bg-subtle text-ink-soft rounded-full px-2 py-0.5">
          运行 {view.comfy.running}
        </span>
        <span className="bg-subtle text-ink-soft rounded-full px-2 py-0.5">
          ComfyUI 排队 {view.comfy.pending}
        </span>
        <span className="bg-subtle text-ink-soft rounded-full px-2 py-0.5">
          本应用排队 {view.queued}
        </span>
        <span className="bg-subtle text-ink-soft rounded-full px-2 py-0.5">待执行 {waiting}</span>
      </div>

      <div className="flex flex-col gap-1">
        {lines.map((line, i) => (
          <span className="text-ink-soft text-xs leading-relaxed" key={i}>
            {line}
          </span>
        ))}
      </div>
    </div>
  );
}

function cpuText(cpuPct: number | null): string {
  return cpuPct === null ? displayValue(null) : `${String(cpuPct)}%`;
}

function ResourceLines({ resources }: { resources: ComfyStatusViewModel }) {
  const metrics = selectVisibleResourceMetrics(resources);
  return (
    <div className="border-border-subtle flex flex-col gap-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink-bright text-sm font-medium">系统资源</span>
        {resources.stale ? (
          <span className="text-warning-strong text-2xs">{STALE_RESOURCE_NOTE}</span>
        ) : null}
      </div>
      <div className="text-2xs flex flex-wrap gap-1.5 tabular-nums">
        <span className="bg-subtle text-ink-soft rounded-full px-2 py-0.5">
          CPU {cpuText(resources.cpuPct)}
        </span>
        {metrics.map(({ descriptor, bar }) => (
          <Hint key={descriptor.key} label={descriptor.title}>
            <span className="bg-subtle text-ink-soft rounded-full px-2 py-0.5">
              {descriptor.label} {fmtBytes(bar.used)}/{fmtBytes(bar.total)}（{bar.pct}%）
            </span>
          </Hint>
        ))}
      </div>
      {resources.degradedNote === null ? null : (
        <span className="text-ink-faint text-2xs">{resources.degradedNote}</span>
      )}
    </div>
  );
}

export function QueueFloatingPanel() {
  const activeTabId = useShellTabs((s) => s.activeTabId);
  const view = useComfyQueue();
  const resources = useComfyReadiness();

  // 与底部状态栏同口径：内嵌 ComfyUI 页签时隐藏，避免覆盖页内底部控件。
  if (activeTabId !== MAIN_TAB_ID) {
    return null;
  }

  const state = buttonState(view);
  const dotState = state.tone === "active" ? "up" : state.tone === "queued" ? "busy" : "idle";

  return (
    // 页面级浮动入口停在这一档（#5914）：高于页面内容与吸顶筛选，低于模态（90）、
    // 下拉（100）与 Toast（1000）—— 对话框打开时它不该压在遮罩之上。
    <div className="z-canvas-max fixed right-4 bottom-10">
      <Popover>
        <PopoverTrigger
          aria-label={`执行总控：${state.label} CPU ${cpuText(resources.cpuPct)}`}
          className="bg-panel text-ink border-border hover:bg-subtle inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-lg"
        >
          <StatusDot pulse={state.tone === "active"} sizeClass="size-1.5" state={dotState} />
          {state.tone === "active" ? (
            <Activity aria-hidden className="size-3.5" data-icon="inline-start" />
          ) : (
            <ListOrdered aria-hidden className="size-3.5" data-icon="inline-start" />
          )}
          <span className="tabular-nums">{state.label}</span>
          <span className="text-ink-faint text-2xs tabular-nums">
            CPU {cpuText(resources.cpuPct)}
          </span>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80" side="top">
          <DetailLines view={view} />
          <ResourceLines resources={resources} />
        </PopoverContent>
      </Popover>
    </div>
  );
}
