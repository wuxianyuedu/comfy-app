"use client";

/** 从 `useWorkflowActions` 拆出的持久化回调块（删除 / 模式 / 模型标签 / 参数映射 /
 *  参数配置 / 同步）：共享同一份缓存失效与动作反馈通道，主 hook 只做接线。 */
import { useCallback } from "react";
import type { useQueryClient } from "@tanstack/react-query";
import type { useTRPC } from "~/trpc/react";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import type { UseWorkflowActionsArgs } from "./use-workflow-online-copy";

type WorkflowPatchActionsArgs = {
  load: UseWorkflowActionsArgs["load"];
  queryClient: ReturnType<typeof useQueryClient>;
  report: ActionReport;
  setWorkflows: UseWorkflowActionsArgs["setWorkflows"];
  trpc: ReturnType<typeof useTRPC>;
  updateMut: UseWorkflowActionsArgs["updateMut"];
};

export function useWorkflowActionsPatch(args: WorkflowPatchActionsArgs) {
  const { load, queryClient, report, setWorkflows, trpc, updateMut } = args;

  /** 一次「库里那一行被改写」之后要作废的客户端缓存。
   *
   *  `detail` 是详情面板的数据源、`detailFull` 是带服务端富化 IO 的那一份（预览
   *  表单读它）、`list` 是所有按行数据派生的角标与对比页签目标的来源 —— 漏掉
   *  `list`，本地 rows 就还是旧行，「磁盘当前内容（未同步）」会一直挂在盘上。
   *  patchWorkflowIO / resyncWorkflow 共用这一份（§12.12）。 */
  const invalidateWorkflowCaches = useCallback(
    async (id: string) => {
      await queryClient.invalidateQueries(trpc.workflow.detail.queryFilter({ id }));
      await queryClient.invalidateQueries(trpc.workflow.detailFull.queryFilter({ id }));
      await queryClient.invalidateQueries(trpc.workflow.list.queryFilter());
    },
    [trpc, queryClient],
  );

  /** 只改 `paramMap`（画布接线）时的精准失效：只作废 `detail` 与 `list`。
   *
   *  `paramMap` 由轻量 `detail` 的 template 提供，列表角标（封装状态）由 `list`
   *  行的 paramMap 派生 —— 这两份必须失效。而 `detailFull` 是服务端富化 IO 的
   *  派生视图，与 paramMap 无关：接线连一次就失效它，会白跑一次 30s 缓存重建 +
   *  富化重拉，并让整棵详情/画布多一轮重渲染（用户实测「连完线卡顿、严重掉帧」
   *  的主要来源之一）。IO 真变了仍由 `patchWorkflowIO` 走全量失效。 */
  const invalidateParamMapCaches = useCallback(
    async (id: string) => {
      await queryClient.invalidateQueries(trpc.workflow.detail.queryFilter({ id }));
      await queryClient.invalidateQueries(trpc.workflow.list.queryFilter());
    },
    [trpc, queryClient],
  );

  /** 多模式持久化。乐观更新本地列表，失败则回滚（重新拉取列表）。 */
  const patchModes = useCallback(
    async (id: string, modes: Array<string>, defaultMode: string) => {
      setWorkflows((prev) =>
        prev.map((workflow) =>
          workflow.id === id
            ? { ...workflow, modes, defaultMode, taskType: defaultMode }
            : workflow,
        ),
      );
      // taskType 与 defaultMode 一并回写：服务端仅在显式传入时才更新该列，
      // 缺了它 DB 的 taskType 会与本地乐观更新的值漂移（旧 type 筛选失准）。
      const result = await runAsyncAction(
        () =>
          updateMut.mutateAsync({
            id,
            modes,
            defaultMode,
            taskType: defaultMode,
          }),
        { report, failureText: "更新模式失败" },
      );
      /* 失败回滚：重新拉取列表，本地乐观更新的值被服务端真值替换。 */
      if (!result.ok) {
        void load();
      }
    },
    [setWorkflows, updateMut, report, load],
  );

  /** 模型标签绑定持久化。乐观更新本地列表，失败回滚。
   *  返回 `null` = 成功；否则回传失败文案（绑定唯一性的冲突原因），
   *  供绑定弹窗就地展示 —— 全局 report 照常走动作错误通道。 */
  const patchModelTags = useCallback(
    async (id: string, names: Array<string>): Promise<string | null> => {
      setWorkflows((prev) =>
        prev.map((workflow) => (workflow.id === id ? { ...workflow, modelTags: names } : workflow)),
      );
      const result = await runAsyncAction(() => updateMut.mutateAsync({ id, modelTags: names }), {
        report,
        failureText: "更新模型标签失败",
      });
      if (!result.ok) {
        void load();
        return result.detail;
      }
      return null;
    },
    [setWorkflows, updateMut, report, load],
  );

  /** 对外参数落点（`paramMap.source.mode:<模式>`）持久化。
   *
   *  PATCH 整列 + 失效 detail / list（不含 detailFull，见
   *  `invalidateParamMapCaches`）：库里拖一条线改落点，预览与编辑器都不该读到
   *  一个过期的 paramMap；列表角标的封装状态由行的 paramMap 派生，也要一起刷。 */
  const patchParamMap = useCallback(
    async (id: string, paramMap: Record<string, unknown>) => {
      await runAsyncAction(
        async () => {
          await updateMut.mutateAsync({ id, paramMap });
          await invalidateParamMapCaches(id);
        },
        { report, failureText: "更新参数映射失败" },
      );
    },
    [updateMut, invalidateParamMapCaches, report],
  );

  /** 整体落库 workflowIO（详情预览里改 seed「控件后行为」等参数级配置）。
   *  成功后失效 detail / detailFull / list 缓存：detailFull 才是预览表单的数据源
   *  （它带服务端富化的 defaultValue），只失效 detail 的话富化 IO 的缓存查询不会
   *  重拉 → 默认值不刷新；列表同理（角标随行数据的封装状态走）。 */
  const patchWorkflowIO = useCallback(
    async (id: string, workflowIO: Record<string, unknown>) => {
      await runAsyncAction(
        async () => {
          await updateMut.mutateAsync({ id, workflowIO });
          await invalidateWorkflowCaches(id);
        },
        { report, failureText: "更新参数配置失败" },
      );
    },
    [updateMut, invalidateWorkflowCaches, report],
  );

  return {
    invalidateWorkflowCaches,
    patchModes,
    patchModelTags,
    patchParamMap,
    patchWorkflowIO,
  };
}
