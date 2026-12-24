"use client";

/**
 * 工作流库的「动作与弹层状态」子 hook（use-workflow-library 的拆分件）：
 * 删除 / 下载 / 同步 / 转换 / 导入 / 批量动作的组合（复用 useWorkflowActions、
 * useWorkflowImport、useWorkflowBatch）以及编辑 / 模型管理 / 导入 / 删除确认弹层开关。
 */
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { runAsyncAction } from "~/lib/async/async-action";
import { useTRPC } from "~/trpc/react";
import { useItemAction } from "~/components/ui/use-item-action";
import type { ToastContextValue } from "../../panels/ToastProvider.tsx";

import { withEnabledState } from "../workflow-library-row-state";
import { useWorkflowActions } from "./use-workflow-actions";
import { useWorkflowImport } from "./use-workflow-import";
import { useWorkflowBatch } from "./use-workflow-batch";
import {
  usePatchModelTagsWithRefresh,
  useManualRefreshFeedback,
} from "./use-workflow-library-parts";
import type { WorkflowLibraryQueries } from "./use-workflow-library-queries";

type WorkflowLibraryActionsDeps = {
  queries: WorkflowLibraryQueries;
  setSelectedId: (updater: (current: string | null) => string | null) => void;
  toast: ToastContextValue;
};

export function useWorkflowLibraryActions({
  queries,
  setSelectedId,
  toast,
}: WorkflowLibraryActionsDeps) {
  const {
    actionError,
    createMut,
    deleteMut,
    exportMut,
    convertMut,
    convertOfficialMut,
    tagsQ,
    load,
    loadModelTags,
    publishMut,
    resyncMut,
    setActionError,
    setEnabledMut,
    setWorkflows,
    updateMut,
    workflows,
  } = queries;
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [showModelManager, setShowModelManager] = useState(false);
  /* 漫剧推荐包面板：与导入弹窗分开的独立入口，避免打开时被弹窗遮住。 */
  const [showAnimePack, setShowAnimePack] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  /* 每条动作的忙碌位收在 `~/components/ui/use-item-action`（含判重入与 finally 清理）。 */
  const bundleAction = useItemAction();
  const resyncAction = useItemAction();
  const convertAction = useItemAction();
  const publishAction = useItemAction();
  const exportLocalAction = useItemAction();
  const toggleEnabledAction = useItemAction();
  /* 只写不读：载入中标志由 `useWorkflowActions` 的 finally 清理，保留这条状态通道。 */
  const [pendingLoading, setPendingLoading] = useState<Record<string, boolean>>({});
  const actions = useWorkflowActions({
    setDeleting,
    setPendingDelete,
    setActionError,
    runBundle: bundleAction.run,
    runResync: resyncAction.run,
    runConvert: convertAction.run,
    runPublish: publishAction.run,
    runExportLocal: exportLocalAction.run,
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
  });
  const importState = useWorkflowImport({
    createMut,
    existingNames: workflows.map((w) => w.name),
    load,
  });
  const patchModelTagsAndRefreshTags = usePatchModelTagsWithRefresh(actions, tagsQ);
  const batch = useWorkflowBatch({
    applyEnabled: (id, enabled) => setEnabledMut.mutateAsync({ id, enabled }).then(() => undefined),
    patchTags: patchModelTagsAndRefreshTags,
    reload: load,
    remove: (id) => deleteMut.mutateAsync({ id }).then(() => undefined),
    rows: workflows,
    setRows: setWorkflows,
    toast,
  });
  /** 重试：清 actionError；转圈与成功提示见 `useManualRefreshFeedback`。 */
  const { refresh, refreshing } = useManualRefreshFeedback(load, toast, setActionError);
  const toggleImport = useCallback(() => {
    /* 打开走 openImport（清陈旧告警 / 错误）；关闭保持原语义。 */
    if (importState.showImport) {
      importState.setShowImport(false);
      return;
    }
    importState.openImport();
  }, [importState]);
  const closeImport = useCallback(() => {
    importState.setShowImport(false);
  }, [importState]);
  const toggleAnimePack = useCallback(() => {
    setShowAnimePack((previous) => !previous);
  }, []);
  const cancelDelete = useCallback(() => {
    setPendingDelete(null);
  }, []);
  /* 切换启用态：成功后同步本地行并失效 list 缓存，其它选用界面下次取数跟着变。 */
  const handleToggleEnabled = useCallback(
    async (id: string, enabled: boolean) => {
      await toggleEnabledAction.run(id, async () => {
        const result = await runAsyncAction(() => setEnabledMut.mutateAsync({ id, enabled }), {
          report: setActionError,
          failureText: enabled ? "启用失败" : "停用失败",
          successText: enabled ? "已启用工作流" : "已停用工作流，所有选用界面不再提供",
        });
        if (result.ok) {
          setWorkflows((prev) => withEnabledState(prev, id, enabled));
          await queryClient.invalidateQueries({ queryKey: trpc.workflow.list.queryKey() });
          void load();
        }
      });
    },
    [toggleEnabledAction, setEnabledMut, setActionError, setWorkflows, queryClient, trpc, load],
  );
  const handleDeleteClick = useCallback(
    (id: string, name: string) => {
      setPendingDelete({ id, name });
      setSelectedId((current) => (current === id ? null : current));
    },
    [setSelectedId],
  );
  const handleEdit = useCallback((id: string) => {
    setEditingId(id);
  }, []);
  /* 关闭编辑器时失效该工作流的详情缓存：IO 编辑里改了默认值 / 覆盖层后，
   * 库详情必须重拉富化 IO 才能看到新默认值（staleTime 会让已挂载详情吃旧数据）。 */
  const handleEditorClose = useCallback(() => {
    const id = editingId;
    setEditingId(null);
    if (id === null || id === "") {
      return;
    }
    void queryClient.invalidateQueries(trpc.workflow.detail.queryFilter({ id }));
    void queryClient.invalidateQueries(trpc.workflow.detailFull.queryFilter({ id }));
  }, [editingId, trpc, queryClient]);
  return {
    editingId,
    setEditingId,
    showModelManager,
    setShowModelManager,
    showAnimePack,
    toggleAnimePack,
    showImport: importState.showImport,
    toggleImport,
    closeImport,
    importState,
    pendingDelete,
    deleting,
    batchApplyTags: batch.applyTags,
    batchBusy: batch.busy,
    batchClearSelection: batch.clear,
    batchDeleteSelected: batch.deleteSelected,
    batchDownloadManifest: batch.downloadManifest,
    batchSelectMany: batch.selectMany,
    batchSelectedIds: batch.selectedIds,
    batchSelectedRows: batch.selectedRows,
    batchSetEnabled: batch.setEnabled,
    batchToggleSelected: batch.toggleSelected,
    cancelDelete,
    confirmDelete: actions.handleDelete,
    bundleBusy: bundleAction.busyId,
    resyncBusy: resyncAction.busyId,
    isBundleBusy: bundleAction.isBusy,
    isResyncBusy: resyncAction.isBusy,
    isConvertBusy: convertAction.isBusy,
    isExportBusy: exportLocalAction.isBusy,
    isPublishBusy: publishAction.isBusy,
    isToggleEnabledBusy: toggleEnabledAction.isBusy,
    pendingLoading,
    actionError,
    refresh,
    refreshing,
    loadModelTags,
    handleToggleEnabled,
    handleDeleteClick,
    handleDownload: actions.downloadJson,
    handleOpenDownloadDir: actions.openDownloadDir,
    handleResync: actions.resyncWorkflow,
    handleConvertToOnline: actions.handleConvertToOnline,
    handleConvertToOfficial: actions.handleConvertToOfficial,
    handlePublishToOnline: actions.handlePublishToOnline,
    handleExportForLocalEdit: actions.handleExportForLocalEdit,
    handleLoadPending: actions.handleLoadPending,
    conflictDialog: actions.conflictDialog,
    resolveConflict: actions.resolveConflict,
    closeConflict: actions.closeConflict,
    onlineCopyConfirm: actions.onlineCopyConfirm,
    resolveOnlineCopyConfirm: actions.resolveOnlineCopyConfirm,
    closeOnlineCopyConfirm: actions.closeOnlineCopyConfirm,
    handleEdit,
    handleEditorClose,
    patchModes: actions.patchModes,
    patchModelTags: patchModelTagsAndRefreshTags,
    patchWorkflowIO: actions.patchWorkflowIO,
    patchParamMap: actions.patchParamMap,
  };
}
