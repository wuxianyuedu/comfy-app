// 桌面壳「退出前确认」的客户端封装。
//
// 与壳的契约（命令与事件名是跨语言字面量：这里是前端唯一出处，Rust 侧在
// `src-tauri/src/lib.rs`）：
//   · `report_active_tasks`：前端上报在跑任务数（口径见 `exit-guard.ts` 的 activeTaskCount）；
//   · 事件 `shell:exit-confirm-requested`：有在跑任务时壳拦下退出并把它发给主窗；
//   · `ack_exit_confirm(seq)`：收到事件先回声「弹框已显示」—— 回声之后壳才肯一直
//     等用户决定（没回声 2s 后壳自动放行退出，页面挂了也不许把关窗变成关不掉）；
//   · `confirm_exit` / `cancel_exit`：用户点「仍然退出」/「继续运行」。
//
// 非壳环境（浏览器 / SSR）与没有这些命令的旧壳一律静默降级：退出维持「关窗即退」。
// 归属：壳交互（桌面侧能力）→ `src/lib/<domain>-client.ts`（AGENTS.md 硬规则 10）。

import { isDesktopShell } from "./desktop-shell-client";
import { parseExitConfirmRequest, type ExitConfirmRequest } from "./exit-guard";
import type { UnlistenFn } from "./window-controls-client";

/** 壳 → 前端的退出确认事件名（Rust 侧 `EXIT_CONFIRM_EVENT` 同一字面量）。 */
export const EXIT_CONFIRM_REQUESTED_EVENT = "shell:exit-confirm-requested";

/** 无需退订时的空取消函数（非壳环境 / 订阅失败降级），与 window-controls-client 同形。 */
const noopUnlisten: UnlistenFn = () => {
  // 有意为空：没有订阅需要释放。
};

/** 上报当前在跑任务数。返回是否真的送到了壳（非壳 / 旧壳 / 失败为 false）。 */
export async function reportActiveTaskCount(count: number): Promise<boolean> {
  if (!isDesktopShell()) {
    return false;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("report_active_tasks", { count });
    return true;
  } catch {
    return false;
  }
}

/** 回声「退出确认框已显示」。返回壳是否认这一声（序号过期 / 失败为 false）。 */
export async function ackExitConfirm(seq: number): Promise<boolean> {
  if (!isDesktopShell()) {
    return false;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return (await invoke<boolean>("ack_exit_confirm", { seq })) === true;
  } catch {
    return false;
  }
}

/** 用户确认退出（「仍然退出」）：壳立刻 `app.exit(0)`。返回是否送达。 */
export async function confirmExit(): Promise<boolean> {
  if (!isDesktopShell()) {
    return false;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("confirm_exit");
    return true;
  } catch {
    return false;
  }
}

/** 用户取消退出（「继续运行」/ 关掉弹框）：壳撤掉挂起的确认提示。返回是否送达。 */
export async function cancelExit(): Promise<boolean> {
  if (!isDesktopShell()) {
    return false;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("cancel_exit");
    return true;
  } catch {
    return false;
  }
}

/**
 * 订阅壳的退出确认事件。非壳环境 / 订阅失败返回空取消函数（调用方无需分支判断）。
 * 载荷解析失败（形状不对）时不调用 handler —— 不弹一个内容不可信的确认框。
 */
export async function onExitConfirmRequested(
  handler: (request: ExitConfirmRequest) => void,
): Promise<UnlistenFn> {
  if (!isDesktopShell()) {
    return noopUnlisten;
  }
  try {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen<unknown>(EXIT_CONFIRM_REQUESTED_EVENT, (event) => {
      const request = parseExitConfirmRequest(event.payload);
      if (request !== null) {
        handler(request);
      }
    });
  } catch {
    return noopUnlisten;
  }
}
