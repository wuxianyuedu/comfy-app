"use client";

// ── 队列/执行总控浮窗（ISSUE #5677）────────────────────────────────────
// 状态栏里的排队信息改为独立悬浮入口：按钮常驻显示简单状态，点开看详细执行/排队信息。
// 数据只订阅 comfy-queue-store（与队列页同源），不新增轮询、不在视图层发请求。

import { Activity, ListOrdered } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { StatusDot } from "~/components/ui/status-dot";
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

export function QueueFloatingPanel() {
  const activeTabId = useShellTabs((s) => s.activeTabId);
  const view = useComfyQueue();

  // 与底部状态栏同口径：内嵌 ComfyUI 页签时隐藏，避免覆盖页内底部控件。
  if (activeTabId !== MAIN_TAB_ID) {
    return null;
  }

  const state = buttonState(view);
  const dotState = state.tone === "active" ? "up" : state.tone === "queued" ? "busy" : "idle";

  return (
    <div className="z-toast fixed right-4 bottom-10">
      <Popover>
        <PopoverTrigger
          aria-label={`执行总控：${state.label}`}
          className="bg-panel text-ink border-border hover:bg-subtle inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-lg"
        >
          <StatusDot pulse={state.tone === "active"} sizeClass="size-1.5" state={dotState} />
          {state.tone === "active" ? (
            <Activity aria-hidden className="size-3.5" data-icon="inline-start" />
          ) : (
            <ListOrdered aria-hidden className="size-3.5" data-icon="inline-start" />
          )}
          <span className="tabular-nums">{state.label}</span>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80" side="top">
          <DetailLines view={view} />
        </PopoverContent>
      </Popover>
    </div>
  );
}
