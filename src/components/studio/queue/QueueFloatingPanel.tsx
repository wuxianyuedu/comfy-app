"use client";

// ── 队列/执行总控浮窗（ISSUE #5677）────────────────────────────────────
// 右下角常驻入口：按钮显示队列状态与 CPU 占用，点开看执行/排队详情和系统资源。
// 队列订阅 comfy-queue-store，资源订阅 comfy-stats-store —— 两者都是既有单点轮询，
// 视图层不新增请求。

import { Activity, ListOrdered } from "lucide-react";
import { useRef, useState } from "react";

import { Hint } from "~/components/ui/hint";
import { Popover, PopoverContent } from "~/components/ui/popover";
import { StatusDot } from "~/components/ui/status-dot";
import { Button } from "~/components/ui/button";
import { useDraggablePosition } from "~/components/ui/use-draggable-position";
import {
  selectVisibleResourceMetrics,
  STALE_RESOURCE_NOTE,
} from "~/components/studio/panels/comfy-resource-metrics";
import {
  useComfyReadiness,
  type ComfyStatusViewModel,
} from "~/components/studio/hooks/use-comfy-readiness";
import { displayValue } from "~/lib/display-value";
import { fmtBytes } from "~/lib/format-bytes";
import { EXTERNAL_QUEUE_NOTICE_PREFIX, externalQueueNotice } from "~/lib/comfyui/external-queue";
import { comfyQueueNotice, useComfyQueue, type ComfyQueueView } from "../hooks/use-comfy-queue";
import { COMFYUI_SHELL_TAB_ID } from "~/lib/shell/comfyui-view-switch";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import { shouldUseTitleBarTabs } from "~/lib/shell/title-bar-derive";
import { titleBarHeightPx } from "~/lib/full-screen-layer";
import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";

// 「执行总控」浮窗可拖动摆位（#6290）：与右下角「创作指挥 Agent」悬浮球同用
// `useDraggablePosition`（拖动 + localStorage 记忆）。默认落点仍是原 `right-4 bottom-10`
// （16 / 40px）；用户拖到哪记到哪，两个右下角浮层不再被迫永久堆叠。
const EXEC_PANEL_POSITION_KEY = "comfyapp:exec-panel-position:v1";
const EXEC_PANEL_DEFAULT_OFFSET = { right: 16, bottom: 40 };

type ButtonState = {
  label: string;
  tone: "idle" | "active" | "queued";
};

function buttonState(view: ComfyQueueView): ButtonState {
  const external = view.external ?? 0;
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
  if (external > 0) {
    return { label: `外部任务 ${external}`, tone: "queued" };
  }
  return { label: "空闲", tone: "idle" };
}

const DetailLines = ({ view }: { view: ComfyQueueView }) => {
  const notice = comfyQueueNotice(view);
  const waiting = view.queued + view.comfy.pending;
  const external = view.external ?? 0;
  /* 外部任务说明是一整段长文案，常驻会把本就不大的浮窗撑满；改成挂在「外部任务 N」
   * 胶囊上的悬停提示，需要看时再悬停。状态栏那一格的 title 契约不变（仍含全文）。 */
  const lines = (
    notice?.title.split("\n") ??
    (view.online
      ? ["当前没有正在执行或排队中的任务。"]
      : ["ComfyUI 未运行，当前没有可读取的执行队列。"])
  ).filter((line) => !line.startsWith(EXTERNAL_QUEUE_NOTICE_PREFIX));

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
        {external > 0 ? (
          <Hint label={externalQueueNotice(external) ?? undefined}>
            <span className="bg-subtle text-ink-soft rounded-full px-2 py-0.5">
              外部任务 {external}
            </span>
          </Hint>
        ) : null}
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
};

function cpuText(cpuPct: number | null): string {
  return cpuPct === null ? displayValue(null) : `${String(cpuPct)}%`;
}

const ResourceLines = ({ resources }: { resources: ComfyStatusViewModel }) => {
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
};

export const QueueFloatingPanel = () => {
  const activeTabId = useShellTabs((s) => s.activeTabId);
  const view = useComfyQueue();
  const resources = useComfyReadiness();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  // 拖动钩子的 onClick 只在「位移没超阈值」时触发 → 点击展开 / 收起；真拖过则只摆位不误开。
  const drag = useDraggablePosition<HTMLDivElement>({
    defaultOffset: EXEC_PANEL_DEFAULT_OFFSET,
    onClick: () => {
      setOpen((prev) => !prev);
    },
    storageKey: EXEC_PANEL_POSITION_KEY,
    /* 桌面壳有 z-chrome 标题行抢占拖动，顶部留出让位区，浮窗永远夹在它下方；
     * 浏览器 / dev 没有应用内标题行，传 0（与 `anchoredOverlayBoundary` 同源）。 */
    topInset: shouldUseTitleBarTabs(isDesktopShell()) ? titleBarHeightPx() : 0,
  });

  // 主应用与内嵌 ComfyUI 网页页签都保留执行总控：用户切到 ComfyUI 网页时仍需要看队列/资源。
  // 其它非主页签继续隐藏，避免覆盖页内底部控件；浮窗本身可拖动（#6290）。
  if (activeTabId !== MAIN_TAB_ID && activeTabId !== COMFYUI_SHELL_TAB_ID) {
    return null;
  }
  // 首帧还没量到落点就不渲染，避免默认位闪一下再跳到记住的位置（与 Agent 悬浮球同口径）。
  if (drag.offset === null) {
    return null;
  }

  const state = buttonState(view);
  const dotState = state.tone === "active" ? "up" : state.tone === "queued" ? "busy" : "idle";

  return (
    <Hint label="执行总控（可拖动改变位置，点击展开）" side="left">
      {/* 页面级浮动入口停在这一档（#5914）：高于页面内容与吸顶筛选，低于模态（90）、
          下拉（100）与 Toast（1000）—— 对话框打开时它不该压在遮罩之上。位置走拖动记忆（#6290）。 */}
      <div
        className={`z-canvas-max fixed touch-none ${drag.dragging ? "cursor-grabbing" : "cursor-grab"}`}
        ref={(el) => {
          anchorRef.current = el;
          drag.elementCallbackRef(el);
        }}
        style={{ bottom: drag.offset.bottom, right: drag.offset.right }}
        {...drag.handleProps}
      >
        <Popover onOpenChange={setOpen} open={open}>
          <PopoverContent anchor={anchorRef} className="w-80" side="top">
            <DetailLines view={view} />
            <ResourceLines resources={resources} />
          </PopoverContent>
        </Popover>
        <Button
          aria-expanded={open}
          aria-label={`执行总控：${state.label} CPU ${cpuText(resources.cpuPct)}`}
          className="bg-panel text-ink border-border hover:bg-subtle h-auto gap-2 rounded-full border px-3 py-1.5 text-xs font-normal shadow-lg"
          size="xs"
          variant="outline"
        >
          <StatusDot pulse={state.tone === "active"} sizeClass="size-1.5" state={dotState} />
          {state.tone === "active" ? (
            <Activity aria-hidden className="size-3.5" data-icon="inline-start" />
          ) : (
            <ListOrdered aria-hidden className="size-3.5" data-icon="inline-start" />
          )}
          <span className="tabular-nums">{state.label}</span>{" "}
          <span className="text-ink-faint text-2xs tabular-nums">
            CPU {cpuText(resources.cpuPct)}
          </span>
        </Button>
      </div>
    </Hint>
  );
};
