/* ── 生成节点的「强制取消」动作（第②层逻辑）
 * 从 ImageGenerationPanel / GlobalStepLogPanel 抽出的同一段逻辑：`cancelling` 标记、
 * ref 持有最新 taskId / 失败回调，以及失败时**本地回滚**打回 error 并带原因
 * （否则按钮一直挂 running，而 SSE 的 error 未必会来）。两处只差「失败时怎么回报」。
 */

"use client";

import { useCallback, useRef } from "react";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { errorText } from "~/lib/error-message";
import { cancelTask } from "~/lib/task-cancel-client";

export type UseCancelTaskArgs = {
  /** 失败时的本地回滚，形态由调用方决定（画布节点 patch，日志面板 setError）。 */
  onFailed: (reason: string) => void;
  /** 当前要取消的任务 id（可能还没就绪 —— 见下方取消回调注释）。 */
  taskId?: string | null | undefined;
};

export type CancelTaskController = {
  cancel: () => Promise<void>;
  cancelling: boolean;
};

export function useCancelTask({ taskId, onFailed }: UseCancelTaskArgs): CancelTaskController {
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const cancelBusy = useBusyAction();

  // 把最新的 taskId / onFailed 放在 ref 里，好让处理器（由异步
  // 回调触发）总能读到新鲜的值，而不必被重建。
  const taskIdRef = useRef(taskId);
  // oxlint-disable-next-line react/refs -- 渲染期同步最新 props 到 ref，供异步取消回调读取（刻意模式）
  taskIdRef.current = taskId;
  const onFailedRef = useRef(onFailed);
  // oxlint-disable-next-line react/refs -- 该 ref 只在事件回调中读写，不参与渲染期读取
  onFailedRef.current = onFailed;

  const cancel = useCallback(async () => {
    /* 不为「taskId 缺失」提前 return ——
     *  旧实现会吞掉「patch({ status: "running" })` 到 `patch({ taskId })`
     *  这一小段窗口内的取消点击（CanvasNode 正在发请求）。/cancel 端点幂等，
     *  对不存在的 taskId 返回 404 且无副作用；缺 id 时只告诉用户没送达。 */
    const currentTaskId = taskIdRef.current;
    if (currentTaskId === undefined || currentTaskId === null || currentTaskId === "") {
      onFailedRef.current("取消请求异常：尚未生成 taskId");
      return;
    }
    try {
      await cancelBusy.run(() => cancelTask(currentTaskId));
      // 取消请求已送达，收尾交给 SSE 的 error 事件。
    } catch (error) {
      onFailedRef.current(errorText(error, "取消请求异常"));
    }
  }, [cancelBusy]);

  return { cancelling: cancelBusy.busy, cancel };
}
