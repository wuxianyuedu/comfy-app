"use client";

/** P4：从 WorkflowLibrary 的动作回调块抽出（handleUpgradeConfirm / handleDelete /
 *  patchModes / patchModelTags / downloadJson / resyncWorkflow / handleLoadPending）。
 *  hook 接收原始状态 setter + trpc mutation，返回稳定回调；组件只留状态与 JSX。
 *  归位 hooks/（规范 17 §17.2 ②）。`setImportErr` 改名 `setActionError`：它承接
 *  动作失败（删除/下载/同步/载入），按 §17.5.4 走「只有用户重试才清」的通道。 */
import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTRPC } from "~/trpc/react";
import type { ActionReport } from "~/lib/async/async-action";
import { useToast } from "../../panels/ToastProvider.tsx";
import { useOnlineCopyFlow, type UseWorkflowActionsArgs } from "./use-workflow-online-copy";
import { useWorkflowActionsDownload } from "./use-workflow-actions-download";
import { useWorkflowActionsExportLocal } from "./use-workflow-actions-export-local";
import { useWorkflowActionLifecycle } from "./use-workflow-actions-lifecycle";
import { useWorkflowActionsPatch } from "./use-workflow-actions-patch";

export function useWorkflowActions(args: UseWorkflowActionsArgs) {
  const {
    setDeleting,
    setPendingDelete,
    setActionError,
    runBundle,
    runConvert,
    runResync,
    runPublish,
    runExportLocal,
    setPendingLoading,
    setWorkflows,
    load,
    updateMut,
    deleteMut,
    resyncMut,
    createMut,
    convertMut,
    convertOfficialMut,
    publishMut,
    exportMut,
  } = args;
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const toast = useToast();

  /* 反馈通道适配：**成功静默**（这一批动作大多刷新列表即可见，
   * 再弹一句是噪声），失败走 toast（规范 16 §16.2.4.30）。 */
  const report: ActionReport = useCallback(
    (kind, detail) => {
      if (kind === "err") {
        toast.error(detail);
      }
    },
    [toast],
  );
  const {
    closeOnlineCopyConfirm,
    handleConvertToOfficial,
    handleConvertToOnline,
    handlePublishToOnline,
    onlineCopyConfirm,
    resolveOnlineCopyConfirm,
  } = useOnlineCopyFlow({
    convertMut,
    convertOfficialMut,
    load,
    publishMut,
    queryClient,
    report,
    runConvert,
    runPublish,
    trpc,
  });

  const { invalidateWorkflowCaches, patchModes, patchModelTags, patchParamMap, patchWorkflowIO } =
    useWorkflowActionsPatch({
      load,
      queryClient,
      report,
      setWorkflows,
      trpc,
      updateMut,
    });

  const { handleDelete, resyncWorkflow, handleLoadPending } = useWorkflowActionLifecycle({
    createMut,
    deleteMut,
    invalidateWorkflowCaches,
    load,
    report,
    resyncMut,
    runResync,
    setActionError,
    setDeleting,
    setPendingDelete,
    setPendingLoading,
    toast,
  });

  const { downloadJson, openDownloadDir } = useWorkflowActionsDownload({
    queryClient,
    report,
    runBundle,
    toast,
    trpc,
  });

  const { conflictDialog, resolveConflict, closeConflict, handleExportForLocalEdit } =
    useWorkflowActionsExportLocal({
      exportMut,
      load,
      queryClient,
      report,
      runExportLocal,
      trpc,
    });

  return {
    handleDelete,
    patchModes,
    patchModelTags,
    patchParamMap,
    patchWorkflowIO,
    downloadJson,
    openDownloadDir,
    resyncWorkflow,
    handleConvertToOnline,
    handleConvertToOfficial,
    handlePublishToOnline,
    handleExportForLocalEdit,
    handleLoadPending,
    /** 转本地同名冲突对话状态 + 三分支处理（ISSUE #5659）。 */
    conflictDialog,
    resolveConflict,
    closeConflict,
    /** 发布/转官方同名覆盖确认（#5732）。 */
    onlineCopyConfirm,
    resolveOnlineCopyConfirm,
    closeOnlineCopyConfirm,
  };
}

/* #6444 拆件：在线复制件的公开符号按原路径从本入口转出。 */
export * from "./use-workflow-online-copy";
