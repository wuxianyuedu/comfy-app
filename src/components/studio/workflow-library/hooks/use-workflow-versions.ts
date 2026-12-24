"use client";

/* ── 工作流历史版本：清单 / 还原 / 删掉某一版（ISSUE #6355，规范 17 §17.2 第②层）──
 *
 * 磁盘工作流「同步」与在线工作流「从 JSON 更新」都是单向覆盖：新版落库那一刻
 * 旧版就没了。这里把「回头路」做成视图可以直接消费的 controller —— 视图只渲染
 * 清单与确认弹窗，判定（哪条能还原 / 还原后要失效哪些缓存）全在这一层。
 *
 * 反馈口径：失败走 toast（与同目录其余动作同一个出口），成功也走 toast 并把清单
 * 重拉一次 —— 还原本身会**新增**一条 reason=restore 的快照（当前版被存下来了），
 * 不复读清单，用户会以为「还原完历史没变」。 */

import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { errorText } from "~/lib/error-message";
import { useItemAction } from "~/components/ui/use-item-action";
import type { WorkflowVersionSummary } from "~/lib/workflow/workflow-version";
import { useToast } from "../../panels/ToastProvider.tsx";
import { useTRPC } from "~/trpc/react";

export type WorkflowVersionsController = {
  /** 正在飞的那一条版本（`null` = 没有动作在跑），视图据此禁用按钮。 */
  busyId: string | null;
  /** 某一条是否在忙（判据收在出口里，视图不再自己写 `busyId === id`）。 */
  isBusy: (versionId: string) => boolean;
  loading: boolean;
  /** 删掉这一版快照（不动工作流本身）。 */
  remove: (versionId: string) => Promise<boolean>;
  /** 还原到这一版。`true` = 成功（视图可据此关闭确认弹窗）。 */
  restore: (versionId: string) => Promise<boolean>;
  /** 当前选中工作流的历史版本（新的在前）；未选中 / 未拉到时空数组。 */
  versions: Array<WorkflowVersionSummary>;
};

export function useWorkflowVersions(workflowId: string | null): WorkflowVersionsController {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const toast = useToast();
  const versionsQuery = useQuery(
    trpc.workflow.versions.queryOptions(
      { id: workflowId ?? "" },
      { enabled: workflowId !== null && workflowId !== "" },
    ),
  );
  const restoreMut = useMutation(trpc.workflow.restoreVersion.mutationOptions());
  const deleteMut = useMutation(trpc.workflow.deleteVersion.mutationOptions());
  /* 忙标记走 `useItemAction`（规范 16 §16.2.4.40）：一屏多条目、一次只忙一条，
   * 复位绑在 `finally` 上、同一条重复点被同步 ref 拦掉 —— 否则连点两次还原会
   * 并发写同一条工作流（后写者把先写者的结果盖掉）。 */
  const itemAction = useItemAction(
    useMemo(() => versionsQuery.data?.versions.map((v) => v.id) ?? [], [versionsQuery.data]),
  );

  const invalidate = useCallback(
    async (id: string) => {
      await queryClient.invalidateQueries(trpc.workflow.versions.queryFilter({ id }));
      /* 还原会换掉 rawJson / paramMap / workflowIO / positions：详情、富化视图与
       * 列表都要重算，只刷新版本清单等于让用户对着旧图怀疑还原没生效。 */
      await queryClient.invalidateQueries(trpc.workflow.detail.queryFilter({ id }));
      await queryClient.invalidateQueries(trpc.workflow.detailFull.queryFilter({ id }));
      await queryClient.invalidateQueries(trpc.workflow.list.queryFilter());
    },
    [queryClient, trpc],
  );

  const restore = useCallback(
    async (versionId: string) => {
      if (workflowId === null || workflowId === "") {
        return false;
      }
      const result = await itemAction.run(versionId, async () => {
        try {
          await restoreMut.mutateAsync({ id: workflowId, versionId });
          toast.success("已还原到这一版", "还原前的版本也已存进历史，可再还原回来");
          await invalidate(workflowId);
          return true;
        } catch (error: unknown) {
          toast.error("还原失败", errorText(error, "请求失败"));
          return false;
        }
      });
      return result === true;
    },
    [invalidate, itemAction, restoreMut, toast, workflowId],
  );

  const remove = useCallback(
    async (versionId: string) => {
      if (workflowId === null || workflowId === "") {
        return false;
      }
      const result = await itemAction.run(versionId, async () => {
        try {
          await deleteMut.mutateAsync({ id: workflowId, versionId });
          await invalidate(workflowId);
          return true;
        } catch (error: unknown) {
          toast.error("删除历史版本失败", errorText(error, "请求失败"));
          return false;
        }
      });
      return result === true;
    },
    [deleteMut, invalidate, itemAction, toast, workflowId],
  );

  return {
    /* 忙的**那一条**（`null` = 没有动作在跑）：视图据此禁用整行按钮。 */
    busyId: itemAction.busyId,
    isBusy: itemAction.isBusy,
    /* 「还没有历史版本」与「正在拉」必须是两件事：前者要给空态说明，
     * 后者不能一闪一闪地说「没有」（那样用户会以为同步没留底）。 */
    loading: versionsQuery.isLoading,
    remove,
    restore,
    versions: versionsQuery.data?.versions ?? [],
  };
}
