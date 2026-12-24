"use client";

// ── ComfyUI 排队 / 当前执行（底部状态栏那一格的数据源）──
// 轮询本体在 `~/lib/comfy/comfy-queue-store`（全页单点持有者，状态栏与队列面板共用一条
// GET /api/comfy/queue，避免重复轮询）。本文件只剩订阅快照 + 纯展示函数：逻辑（notice
// 文案 / 耗时格式化）走纯函数，视图不再自己发请求（硬规则 10）。

import { useSyncExternalStore } from "react";

import { formatDurationMs } from "~/lib/progress";
import { externalQueueNotice } from "~/lib/comfyui/external-queue";
import {
  COMFY_QUEUE_POLL_MS,
  subscribeComfyQueue,
  getComfyQueueSnapshot,
  getComfyQueueServerSnapshot,
  type ComfyQueueView,
} from "~/lib/comfy/comfy-queue-store";

export { COMFY_QUEUE_POLL_MS };
export type { ComfyQueueView };

/**
 * 已运行时长 → `mm:ss`（超过一小时带上小时）。
 * 实现收在 `~/lib/progress` 的 `formatDurationMs`（画布进度覆盖层用同一份），
 * 这里保留旧名字作为本域的引用出口。
 */
export function formatElapsed(ms: number): string {
  return formatDurationMs(ms);
}

/** 状态栏那一格该说什么（纯函数，组件只管渲染）。返回 null = 不占位。 */
export type ComfyQueueNotice = {
  text: string;
  title: string;
};

function nonNullLines(parts: Array<string | null>): Array<string> {
  return parts.filter((part): part is string => part !== null);
}

function pendingOnlyNotice(waiting: number, external: number): ComfyQueueNotice | null {
  if (waiting === 0 && external === 0) {
    return null;
  }
  const textParts = nonNullLines([
    external > 0 ? `外部任务 ${String(external)}` : null,
    waiting > 0 ? `排队 ${String(waiting)}` : null,
  ]);
  const titleParts = nonNullLines([
    external > 0 ? externalQueueNotice(external) : null,
    waiting > 0 ? `ComfyUI 队列里有 ${String(waiting)} 个任务待执行` : null,
  ]);
  return { text: textParts.join(" · "), title: titleParts.join("\n") };
}

function runningNotice(
  view: ComfyQueueView,
  running: NonNullable<ComfyQueueView["running"]>,
  waiting: number,
  external: number,
): ComfyQueueNotice {
  const elapsed = formatElapsed(view.elapsedMs ?? 0);
  const head = nonNullLines([elapsed, running.workflowName ?? null, running.model ?? null]).filter(
    (part) => part !== "",
  );
  const suffix = nonNullLines([
    waiting > 0 ? `排队 ${String(waiting)}` : null,
    external > 0 ? `外部任务 ${String(external)}` : null,
  ]);
  const base = `▶ ${head.join(" · ")}`;
  const text = suffix.length > 0 ? `${base}（${suffix.join(" · ")}）` : base;
  const title = nonNullLines([
    `正在执行：${running.workflowName ?? "（未知工作流）"}`,
    running.model === null ? "模型：未能从本次工作流里识别" : `模型：${running.model}`,
    `已运行：${elapsed}　进度：${running.progress}%`,
    running.nodeType === null ? null : `当前节点：${running.nodeType}`,
    `ComfyUI 队列：运行 ${String(view.comfy.running)} · 排队 ${String(view.comfy.pending)}　本应用排队：${String(view.queued)}`,
    external > 0 ? externalQueueNotice(external) : null,
  ]);
  return { text, title: title.join("\n") };
}

export function comfyQueueNotice(view: ComfyQueueView): ComfyQueueNotice | null {
  /* ComfyUI 离线时不占位：状态栏已有「ComfyUI 未运行，显存/内存暂不可用」那条
   * 降级提示，同一件事报两遍只会让那一行更吵。 */
  if (!view.online) {
    return null;
  }
  const waiting = view.queued + view.comfy.pending;
  const external = view.external ?? 0;
  if (view.running === null) {
    /* 没在跑但有排队（或 ComfyUI 里只有外部任务）：只报队列，不编造一个「正在执行」。 */
    return pendingOnlyNotice(waiting, external);
  }
  return runningNotice(view, view.running, waiting, external);
}

/** 订阅同一份队列与运行快照（全页单点持有，见 `comfy-queue-store`）。 */
export function useComfyQueue(): ComfyQueueView {
  return useSyncExternalStore(
    subscribeComfyQueue,
    getComfyQueueSnapshot,
    getComfyQueueServerSnapshot,
  );
}
