// 桌面壳「退出前确认」的纯口径：在跑任务数怎么算、壳的事件载荷怎么解析。
//
// 壳侧同一条口径在 `src-tauri/src/lib.rs` 的 `ExitGuardState` 注释与
// `docs/standards/launch-and-build.md` §1.9。本文件只有纯函数，没有 IO / 状态，
// 方便被客户端封装与视图层的 hook 共用，也方便直接断言边界。

import { isRecord } from "~/lib/is-record";
import type { ComfyQueueStatus } from "~/lib/comfyui/queue-status-types";

/** 非负整数化（外部快照字段防御：负数 / 小数都不该把计数放大或变负）。 */
function nonNegativeInt(value: number): number {
  return value > 0 ? Math.trunc(value) : 0;
}

/**
 * 「在跑任务数」：壳据此决定要不要在退出前拦下并弹确认。
 *
 * 口径 = 与队列页 / 状态栏同源的 `/api/comfy/queue` 快照：
 *   · `running`：本应用任务队列里正在执行的那一条（有则 1；接口本身给的是「当前
 *     在跑的那一个」，与 `findRunningForStatusBar` 同口径）；
 *   · `queued`：本应用排队中的任务数（`task` 表 QUEUED 计数）；
 *   · `comfy.pending`：ComfyUI 自己的待执行队列（从 ComfyUI 页面直接排的队也算 ——
 *     退出会连带关掉非保活模式的 ComfyUI）。
 *
 * 0 = 没在跑，退出不拦（维持「关窗即退」）。
 */
export function activeTaskCount(
  view: Pick<ComfyQueueStatus, "running" | "queued" | "comfy">,
): number {
  const running = view.running === null ? 0 : 1;
  return running + nonNegativeInt(view.queued) + nonNegativeInt(view.comfy.pending);
}

/** 壳 → 前端的退出确认事件载荷（字段名与 Rust 侧 `serde_json::json!` 一致）。 */
export type ExitConfirmRequest = {
  /** 壳拦下这次退出时前端上报的在跑任务数（写进弹框文案）。 */
  runningTasks: number;
  /** 这一轮提示的序号：回声 `ack_exit_confirm` 时原样带回。 */
  seq: number;
  /** 退出请求来源：`window-close`（关主窗）/ `tray-quit`（托盘「退出」）。 */
  source: string;
};

/**
 * 解析壳发来的事件载荷；形状不对返回 `null`（不猜、不拿默认值冒充）。
 *
 * 事件来自跨语言边界（Rust `serde_json::json!`）：类型声明只保证「我们期望的
 * 形状」，运行期仍按未知值收窄一遍 —— 坏载荷不该弹出一个写着 `undefined` 的
 * 确认框，也不该被当成「任务数为 0」静默吞掉。
 */
export function parseExitConfirmRequest(payload: unknown): ExitConfirmRequest | null {
  if (!isRecord(payload)) {
    return null;
  }
  const seq = payload["seq"];
  const runningTasks = payload["runningTasks"];
  if (
    typeof seq !== "number" ||
    !Number.isFinite(seq) ||
    typeof runningTasks !== "number" ||
    !Number.isFinite(runningTasks)
  ) {
    return null;
  }
  return {
    seq,
    runningTasks,
    source: typeof payload["source"] === "string" ? payload["source"] : "",
  };
}
