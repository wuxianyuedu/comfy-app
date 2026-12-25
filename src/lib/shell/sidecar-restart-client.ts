// 壳 → 前端的「内嵌服务自动重启耗尽」事件订阅（桌面侧能力客户端）。
//
// 与壳的契约（事件名是跨语言字面量）：
//   · 事件 `shell:sidecar-restart-exhausted`：壳在运行期 sidecar 连续崩溃、
//     按退避自动重启若干次仍无法恢复时推给主窗；载荷形状见
//     `./app-service-exit` 的 `SidecarRestartExhaustedNotice`。
//
// 非壳环境（浏览器 / SSR）与没有这个事件的旧壳一律静默降级：返回空取消函数，
// 界面行为维持原样（断开状态仍由探活 + 结束记录那条链给出）。

import { isDesktopShell } from "./desktop-shell-client";
import {
  parseSidecarRestartExhaustedNotice,
  SIDECAR_RESTART_EXHAUSTED_EVENT,
  type SidecarRestartExhaustedNotice,
} from "./app-service-exit";

export type Unlisten = () => void;

const noopUnlisten: Unlisten = () => {
  // 有意为空：没有订阅需要释放。
};

/** 订阅壳的自动重启耗尽事件；载荷形状不对时不调用 handler。 */
export async function onSidecarRestartExhausted(
  handler: (notice: SidecarRestartExhaustedNotice) => void,
): Promise<Unlisten> {
  if (!isDesktopShell()) {
    return noopUnlisten;
  }
  try {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen<unknown>(SIDECAR_RESTART_EXHAUSTED_EVENT, (event) => {
      const notice = parseSidecarRestartExhaustedNotice(event.payload);
      if (notice !== null) {
        handler(notice);
      }
    });
  } catch {
    return noopUnlisten;
  }
}
