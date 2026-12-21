"use client";

// 退出前确认弹框：有在跑任务时，壳拦下「关主窗 / 托盘退出」并
// 发事件到主窗，由这里弹一句确认 —— 用户点「仍然退出」才真正退出，点「继续运行」
// 就留在应用里。没有在跑任务时壳直接放行，这里什么都不弹（零打扰）。
//
// 逻辑全在 hook + `~/lib/shell/*` 客户端；本组件只管渲染（硬规则 10：视图层不写 IO）。
// 挂在根布局（`src/app/layout.tsx`）常驻：与 `<QueueFloatingPanel />` 同一层，
// 所有路由都在场。

import { ConfirmDialog } from "~/components/ui/confirm-dialog";

import { useExitConfirmGuard } from "./hooks/use-exit-confirm-guard";

export const ExitConfirmGuard = () => {
  const { request, confirm, cancel } = useExitConfirmGuard();
  return (
    <ConfirmDialog
      cancelLabel="继续运行"
      confirmLabel="仍然退出"
      danger
      description={
        request === null
          ? ""
          : `还有 ${request.runningTasks} 个任务正在运行或排队。现在退出会中断正在执行的任务，排队中的任务也不会再执行。`
      }
      // 破坏性且不可撤销：初始焦点落在「继续运行」上，误按 Enter 不会直接退。
      initialFocus="cancel"
      onClose={cancel}
      onConfirm={confirm}
      open={request !== null}
      title="仍有任务在运行，确定退出？"
    />
  );
};
