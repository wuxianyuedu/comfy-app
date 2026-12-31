"use client";

// ── 历史列表的任务级动作（取消 / 删除确认 / 重试 / 日志弹窗）───────────────
// 从 useHistoryList 拆出：这些动作都作用在单条任务上，按同一份反馈通道汇报。

import { useCallback, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { useQueryClient } from "@tanstack/react-query";

import type { QueueTaskLogTarget } from "~/components/studio/queue/QueueTaskLogModal";
import { useItemAction } from "~/components/ui/use-item-action";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
/* 取消走集中出口（`task-cancel-client`）：这里此前自己挂了一份
 * `useMutation(trpc.task.cancel.mutationOptions())`，于是「取消失败怎么提示」在历史面板与画布
 * 面板各说一套（§12.14 端点收口）。取消的服务端语义见 ADR §14 D2。 */
import { cancelTask } from "~/lib/task-cancel-client";
import type { useTRPC } from "~/trpc/react";

import { buildModelTestRetryPayload } from "../history-detail-derive";
import type { ModelTestRetryPayload } from "../history-detail-derive";
import type { TaskItem } from "../history-types";
import { withoutTaskInPages } from "../history-utils";

type ListInputLike = { countStatus: string; status: string; take: number };

export function useHistoryListTaskActions(args: {
  detailId: string | null;
  listInput: ListInputLike;
  onDeleted?: (id: string) => void;
  onReprintToModelTest: (payload: ModelTestRetryPayload) => void;
  queryClient: ReturnType<typeof useQueryClient>;
  refresh: () => void;
  report: ActionReport;
  setDetailId: (id: string | null) => void;
  trpc: ReturnType<typeof useTRPC>;
}) {
  const {
    detailId,
    listInput,
    onDeleted,
    onReprintToModelTest,
    queryClient,
    refresh,
    report,
    setDetailId,
    trpc,
  } = args;
  const deleteTask = useMutation(trpc.task.delete.mutationOptions());

  const cancel = useCallback(
    async (id: string) => {
      await runAsyncAction(() => cancelTask(id), {
        report,
        failureText: "取消失败，请稍后重试",
        successText: "已发送取消请求",
      });
      refresh();
    },
    [refresh, report],
  );

  /* 删除走非阻塞确认弹窗：原生 confirm() 在 IAB 里可冻结渲染进程。 */
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const remove = useCallback((id: string) => {
    setRemoveTarget(id);
  }, []);
  const cancelRemove = useCallback(() => {
    setRemoveTarget(null);
  }, []);
  const confirmRemove = useCallback(async () => {
    const id = removeTarget;
    if (!id) {
      return;
    }
    setRemoveTarget(null);
    await runAsyncAction(
      async () => {
        await deleteTask.mutateAsync({ id });
        /* 乐观移除：直接改无限查询缓存里的各页（避免本地镜像 state） */
        queryClient.setQueryData(
          trpc.task.list.infiniteQueryKey(listInput),
          /* 键自带 DataTag：`old` 的形状由查询结果推导，不再手写窄类型 */
          (old) => {
            if (!old) {
              return old;
            }
            return {
              ...old,
              pages: withoutTaskInPages(old.pages, id),
            };
          },
        );
        if (detailId === id) {
          setDetailId(null);
        }
        onDeleted?.(id);
        // 删除后总数/状态计数与 skip 游标会漂移：重置列表查询保证计数与分页正确。
        void queryClient.invalidateQueries({
          queryKey: trpc.task.list.infiniteQueryKey(listInput),
        });
      },
      { report, failureText: "删除失败", successText: "已删除任务记录与产物" },
    );
  }, [
    deleteTask,
    detailId,
    listInput,
    onDeleted,
    removeTarget,
    report,
    queryClient,
    setDetailId,
    trpc,
  ]);

  /* 重试 = 折成带参预填载荷交给「测试模型」，用户确认后点生成才真正重跑。 */
  /* 重试忙碌位收在 useItemAction（§16.2.4.40）：四处共用一份「同一条重复点」判据。 */
  const retryAction = useItemAction();
  const retry = useCallback(
    async (task: TaskItem) => {
      await retryAction.run(task.id, async () => {
        await runAsyncAction(
          async () => {
            const taskDetail = await queryClient.fetchQuery(
              trpc.task.detail.queryOptions({ id: task.id }),
            );
            const contracts = await queryClient.fetchQuery(
              trpc.llm.modeContractsGet.queryOptions(undefined),
            );
            onReprintToModelTest(
              buildModelTestRetryPayload({
                detail: taskDetail,
                mode: taskDetail.type,
                // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                contracts: contracts.contracts ?? null,
              }),
            );
            return { ok: true as const };
          },
          {
            report,
            failureText: "重试失败：未能取到该任务的参数",
            successText: "已在「测试模型」预填该任务的参数 —— 确认后点「生成」开始重试",
          },
        );
      });
    },
    [onReprintToModelTest, queryClient, report, retryAction, trpc],
  );

  /* 日志弹窗的目标行：openLog 那一刻的快照（与队列页同一理由——轮询换对象
   * 身份不该重挂弹窗、重订 SSE）。 */
  const [logTarget, setLogTarget] = useState<QueueTaskLogTarget | null>(null);
  const openLog = useCallback((task: TaskItem) => {
    setLogTarget({
      error: task.error ?? null,
      id: task.id,
      status: task.status,
      workflowName: task.workflowName,
    });
  }, []);
  const closeLog = useCallback(() => {
    setLogTarget(null);
  }, []);

  /* 行级判据收成稳定函数（规范 04 §4.8）：此前 return 里现造箭头，
   * 每次 controller 重建都换身份，memo 的卡片列表因此陪跑。 */
  const isRetrying = useCallback((id: string) => retryAction.isBusy(id), [retryAction]);

  return {
    cancel,
    remove,
    removeTarget,
    confirmRemove,
    cancelRemove,
    retry,
    retryingId: retryAction.busyId,
    isRetrying,
    logTarget,
    openLog,
    closeLog,
    deleteTask,
  };
}
