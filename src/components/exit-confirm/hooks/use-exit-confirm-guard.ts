"use client";

// 桌面壳「退出前确认」的视图侧状态机：上报在跑任务数、接壳的
// 退出确认事件、把用户的选择回给壳。壳侧判据见 `src-tauri/src/lib.rs` 的
// `ExitGuardState`；口径（与队列页 / 状态栏同源）见 `src/lib/shell/exit-guard.ts`。

import { useCallback, useEffect, useState } from "react";

import { useComfyQueue } from "~/components/studio/hooks/use-comfy-queue";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import { activeTaskCount, type ExitConfirmRequest } from "~/lib/shell/exit-guard";
import {
  ackExitConfirm,
  cancelExit,
  confirmExit,
  onExitConfirmRequested,
  reportActiveTaskCount,
} from "~/lib/shell/exit-guard-client";
import { beginStaleRun } from "~/lib/stale-run";

export type ExitConfirmGuardState = {
  /** 用户点「继续运行」/ 关掉弹框。 */
  cancel: () => void;
  /** 用户点「仍然退出」。 */
  confirm: () => void;
  /** 当前要显示的确认请求；`null` = 不弹框（非壳环境恒为 `null`）。 */
  request: ExitConfirmRequest | null;
};

export function useExitConfirmGuard(): ExitConfirmGuardState {
  // 与队列页 / 状态栏同一个快照源（全页单点的 `/api/comfy/queue` 订阅）。
  const queue = useComfyQueue();
  const activeCount = activeTaskCount(queue);
  const [request, setRequest] = useState<ExitConfirmRequest | null>(null);

  // 在跑任务数一变就上报给壳：壳在「关主窗 / 托盘退出」那一刻读的就是这个数。
  // 首帧先报 0 也无妨（幂等）—— 未上报 = 0 本来就是缺省态。
  useEffect(() => {
    if (!isDesktopShell()) {
      return;
    }
    void reportActiveTaskCount(activeCount);
  }, [activeCount]);

  // 订阅壳的退出确认事件。StrictMode 双挂载：清理先于注册完成的那次订阅用
  // stale-run 守卫作废（与 LogProvider 的壳事件订阅同一写法）。
  useEffect(() => {
    if (!isDesktopShell()) {
      return;
    }
    const guard = beginStaleRun();
    let unlisten: (() => void) | undefined;
    void onExitConfirmRequested((incoming) => {
      // 先回声再弹框：壳收到回声才肯一直等用户决定（没回声 2s 后自动放行退出）。
      void ackExitConfirm(incoming.seq);
      setRequest(incoming);
    }).then((off) => {
      guard.commit(() => {
        unlisten = off;
      });
    });
    return () => {
      guard.dispose();
      unlisten?.();
    };
  }, []);

  // 弹框期间任务跑完（在跑数归零）：撤掉壳那边的挂起并关掉这个过期的弹框 ——
  // 没必要再问「要退出吗」。这是外部快照变化驱动的派生清理，不是渲染期写状态。
  useEffect(() => {
    if (request === null || activeCount > 0) {
      return;
    }
    void cancelExit();
    // oxlint-disable-next-line react/set-state-in-effect -- 在跑任务数归零 ⇒ 关闭已过期的退出确认框
    setRequest(null);
  }, [request, activeCount]);

  const confirm = useCallback(() => {
    setRequest(null);
    void confirmExit();
  }, []);

  const cancel = useCallback(() => {
    setRequest(null);
    void cancelExit();
  }, []);

  return { request, confirm, cancel };
}
