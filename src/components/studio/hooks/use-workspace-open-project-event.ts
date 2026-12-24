"use client";

// 订阅「打开某个项目」的应用事件（触发方是控制台 AI 成片动作型预设）。
// `WorkspacePage` 握有 `handleOpenServerProject`，用一个单行调用接上事件即可；
// 订阅本身收在这里，便于用单测判「事件 → 打开回调」这一跳。

import { useEffect } from "react";

import { subscribeAppEvent } from "~/lib/app-events";

export function useWorkspaceOpenProjectEvent(
  onOpenProject: (projectId: string) => void | Promise<void>,
): void {
  useEffect(
    () =>
      subscribeAppEvent("workspace:open-project", ({ projectId }) => {
        void onOpenProject(projectId);
      }),
    [onOpenProject],
  );
}
