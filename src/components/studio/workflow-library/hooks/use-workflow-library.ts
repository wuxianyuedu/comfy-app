"use client";

/**
 * WorkflowLibrary 的业务逻辑层（规范 17 §17.2 第②层）：列表/标签查询与同步、三级筛选 + 搜索、删除/下载/同步/载入四个动作（复用 `useWorkflowActions`）、导入面板
 * 状态（复用 `useWorkflowImport`）、编辑器与模型管理弹层开关。视图只消费 controller
 * （不碰 tRPC、不算规则）。错误通道按 §17.5.4 分 `actionError`（用户重试才清）与`loadError`（重新拉取成功即消）。
 *
 * 本函数只做组合与返回：查询/列表数据在 `use-workflow-library-queries.ts`，
 * 筛选排序与派生在 `use-workflow-library-filters.ts`，动作与弹层状态在
 * `use-workflow-library-actions.ts`。
 */

import { useState } from "react";

import { useToast } from "../../panels/ToastProvider";
import type { WorkflowLibraryController } from "./use-workflow-library-parts";
import { LIST_STALL_MS } from "./use-workflow-library-parts";
import { useWorkflowLibraryQueries } from "./use-workflow-library-queries";
import { useWorkflowLibraryFilters } from "./use-workflow-library-filters";
import { useWorkflowLibraryActions } from "./use-workflow-library-actions";

export type { WorkflowLibraryController };
export { LIST_STALL_MS };

export function useWorkflowLibrary(): WorkflowLibraryController {
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const queries = useWorkflowLibraryQueries(toast);
  const filters = useWorkflowLibraryFilters(queries.workflows, queries.localPending, selectedId);
  const actions = useWorkflowLibraryActions({ queries, setSelectedId, toast });

  return {
    workflows: filters.workflows,
    pendingRows: filters.pendingRows,
    sourceCounts: filters.sourceCounts,
    typeCounts: filters.typeCounts,
    modelTags: queries.modelTags,
    modelTagBuiltinEditable: queries.tagsQ.data?.builtinEditable ?? false,
    search: filters.search,
    setSearch: filters.setSearch,
    hasActiveFilters: filters.hasActiveFilters,
    clearFilters: filters.clearFilters,
    libraryEmpty: filters.libraryEmpty,
    sourceFilters: filters.sourceFilters,
    setSourceFilters: filters.setSourceFilters,
    typeFilters: filters.typeFilters,
    setTypeFilters: filters.setTypeFilters,
    modelFilter: filters.modelFilter,
    setModelFilter: filters.setModelFilter,
    sortBy: filters.sortBy,
    setSortBy: filters.setSortBy,
    sortDir: filters.sortDir,
    setSortDir: filters.setSortDir,
    selectedId,
    selectedRow: filters.selectedRow,
    selectedHiddenByFilter: filters.selectedHiddenByFilter,
    setSelectedId,
    editingId: actions.editingId,
    setEditingId: actions.setEditingId,
    showModelManager: actions.showModelManager,
    setShowModelManager: actions.setShowModelManager,
    showAnimePack: actions.showAnimePack,
    toggleAnimePack: actions.toggleAnimePack,
    showImport: actions.showImport,
    toggleImport: actions.toggleImport,
    closeImport: actions.closeImport,
    importState: actions.importState,
    pendingDelete: actions.pendingDelete,
    deleting: actions.deleting,
    batchApplyTags: actions.batchApplyTags,
    batchBusy: actions.batchBusy,
    batchClearSelection: actions.batchClearSelection,
    batchDeleteSelected: actions.batchDeleteSelected,
    batchDownloadManifest: actions.batchDownloadManifest,
    batchSelectMany: actions.batchSelectMany,
    batchSelectedIds: actions.batchSelectedIds,
    batchSelectedRows: actions.batchSelectedRows,
    batchSetEnabled: actions.batchSetEnabled,
    batchToggleSelected: actions.batchToggleSelected,
    cancelDelete: actions.cancelDelete,
    confirmDelete: actions.confirmDelete,
    bundleBusy: actions.bundleBusy,
    resyncBusy: actions.resyncBusy,
    isBundleBusy: actions.isBundleBusy,
    isResyncBusy: actions.isResyncBusy,
    isConvertBusy: actions.isConvertBusy,
    isExportBusy: actions.isExportBusy,
    isPublishBusy: actions.isPublishBusy,
    isToggleEnabledBusy: actions.isToggleEnabledBusy,
    pendingLoading: actions.pendingLoading,
    actionError: queries.actionError,
    loadError: queries.loadError,
    loading: queries.loading,
    loadStalled: queries.loadStalled,
    localRootsHint: queries.localRootsHint,
    load: queries.load,
    refresh: actions.refresh,
    refreshing: actions.refreshing,
    loadModelTags: queries.loadModelTags,
    handleToggleEnabled: actions.handleToggleEnabled,
    handleDeleteClick: actions.handleDeleteClick,
    handleDownload: actions.handleDownload,
    /* 与「下载」成对：下载发起自应用内部，用户看不到浏览器那条记录。 */
    handleOpenDownloadDir: actions.handleOpenDownloadDir,
    handleResync: actions.handleResync,
    handleConvertToOnline: actions.handleConvertToOnline,
    handleConvertToOfficial: actions.handleConvertToOfficial,
    handlePublishToOnline: actions.handlePublishToOnline,
    handleExportForLocalEdit: actions.handleExportForLocalEdit,
    handleLoadPending: actions.handleLoadPending,
    /* 转本地同名冲突对话。 */
    conflictDialog: actions.conflictDialog,
    resolveConflict: actions.resolveConflict,
    closeConflict: actions.closeConflict,
    /* 发布/转官方同名覆盖确认。 */
    onlineCopyConfirm: actions.onlineCopyConfirm,
    resolveOnlineCopyConfirm: actions.resolveOnlineCopyConfirm,
    closeOnlineCopyConfirm: actions.closeOnlineCopyConfirm,
    handleEdit: actions.handleEdit,
    handleEditorClose: actions.handleEditorClose,
    patchModes: actions.patchModes,
    patchModelTags: actions.patchModelTags,
    patchWorkflowIO: actions.patchWorkflowIO,
    patchParamMap: actions.patchParamMap,
  };
}
