"use client";

/* 画布节点挂载对账：节点带着陈旧 status="running" 加载（dev server 重启 /
 * 运行中重开页签）时内存 patch 链已丢失，而 DB 任务行可能已被 runner 标成终态；
 * 没有这一步卡片会永远停在「生成中…」。从 use-generate 拆出，让挂载对账
 * 与生成 / 重试逻辑各自独立、且覆盖显式 TIMEOUT 终态。 */

import { useEffect } from "react";

import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import type { CanvasNodePatch } from "./use-node-patch";
import { beginStaleRun } from "~/lib/stale-run";
import { vanillaApi } from "~/trpc/vanilla";

export function useTaskReconcile({
  patch,
  status,
  taskId,
}: {
  patch: (p: CanvasNodePatch) => void;
  status: CanvasNodeData["status"];
  taskId: string;
}) {
  useEffect(() => {
    if (status !== "running" || !taskId) {
      return;
    }
    /* 这一轮的作废守卫：节点卸载 / 换任务时，对账结论一律不落地。 */
    const guard = beginStaleRun();
    void (async () => {
      try {
        const t = await vanillaApi.task.detail.query({ id: taskId });
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
        if (!t?.status) {
          return;
        }
        if (t.status === "RUNNING") {
          // 在另一个 runner 上合法地仍在运行 —— 节点保持原样。
          return;
        }
        if (t.status === "SUCCEEDED") {
          const hasImages = Boolean(t.resultImages);
          guard.commit(() => {
            patch({
              status: "done",
              error: undefined,
              progress: 100,
              ...(hasImages ? { resultImages: t.resultImages } : {}),
            });
          });
        } else if (t.status === "FAILED" || t.status === "TIMEOUT" || t.status === "CANCELLED") {
          guard.commit(() => {
            patch({
              status: "error",
              error:
                t.error ??
                (t.status === "CANCELLED"
                  ? "已取消"
                  : t.status === "TIMEOUT"
                    ? "生成超时"
                    : "生成失败"),
              progress: 0,
            });
          });
        }
      } catch {
        /* catch-ignore: 网络抖动 —— 静默忽略；用户重触发 / runner 恢复后， GlobalStepLogPanel 的实时 SSE 会自己追上。 */
      }
    })();
    return () => {
      guard.dispose();
    };
    /* `patch` 是稳定引用（父级 useCallback([id, setNodes]) 的产物）⇒ 写进依赖
     * 不改变触发时机，每个 (status="running", taskId) 仍只对账一次。 */
  }, [patch, status, taskId]);
}
