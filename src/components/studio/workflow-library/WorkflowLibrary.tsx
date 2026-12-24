"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { useViewTabActive } from "~/components/ui/view-tab-active";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "~/components/ui/resizable";
import { ModelTagManager } from "../models/ModelTagManager.tsx";
import { WorkspaceFrame } from "../shell/ViewContainer.tsx";
import { markSubviewOpenStart } from "../panels/subview-open-log.ts";
import { takePendingWorkflowOpen } from "~/lib/workflow/workflow-library-open";
import { DeleteWorkflowModal } from "../panels/DeleteWorkflowModal.tsx";
import { WorkflowImportPanel } from "../workflow/WorkflowImportPanel.tsx";
import { AnimeWorkflowPackPanel } from "./sections/AnimeWorkflowPackPanel";
import { WorkflowLibraryHeader } from "./WorkflowLibraryHeader";
import { WorkflowLibraryList } from "./WorkflowLibraryList";
import { WorkflowLibraryDetail } from "./WorkflowLibraryDetail";
import { LocalConflictDialog } from "./sections/LocalConflictDialog";
import { OnlineCopyConfirmDialog } from "./sections/OnlineCopyConfirmDialog";
import { useWorkflowLibrary } from "./hooks/use-workflow-library";

/**
 * 懒加载画布编辑器。它是个 7k 行的模块；把它挡在
 * 动态 import 后面，意味着编辑本文件不再逼 webpack 在每次保存时
 * 重编译编辑器图。
 */
const WorkflowCanvasEditor = dynamic(
  () => import("../canvas/WorkflowCanvasEditor").then((mod) => mod.WorkflowCanvasEditor),
  {
    ssr: false,
    /* 分块未到时的过渡屏（ISSUE #4511：骨架形态，与路由级加载态同一口径）：
     * 吃满内容列、不当整窗浮层。只在 `editingId` 时才挂载，不能常驻：`dynamic()`
     * 一渲染就下载，常驻会让打开工作流库的一两秒里整条内容列被加载屏盖住。 */
    loading: () => (
      <div
        aria-label="加载工作流编辑器"
        className="bg-bg absolute inset-0 flex flex-col gap-3 p-4"
        role="status"
      >
        <div className="flex items-center gap-2">
          <div className="bg-subtle h-6 w-40 rounded-md" />
          <div className="bg-subtle ml-auto h-7 w-20 rounded-md" />
        </div>
        <div className="bg-surface-2 min-h-0 flex-1 rounded-xl" />
      </div>
    ),
  },
);

/**
 * WorkflowLibrary 左右分栏：左侧可搜索列表，右侧选中项详情（画布预览、参数表单、
 * 源文件、操作入口）。按规范 17 §17.2 ④，状态与规则在 hooks/use-workflow-library、
 * 筛选与计数在 workflow-library-config；本文件只取 controller → 传视图 → 挂弹层。
 */
export const WorkflowLibrary = () => {
  const c = useWorkflowLibrary();
  const isTabActive = useViewTabActive();
  /* 批量选择模式（#5733）：只在列表内勾选，点行不打开详情。 */
  const [batchSelectionMode, setBatchSelectionMode] = useState(false);
  /* 外部「打开某条工作流」的一次性请求（#5713）：目标由
   * `requestWorkflowOpen` 记为 pending 再切视图（库可能是首次挂载，纯广播事件
   * 会丢）；本页签激活时取走并选中，默认落在「编辑对外参数」页签。 */
  useEffect(() => {
    if (!isTabActive) {
      return;
    }
    const pending = takePendingWorkflowOpen();
    if (pending !== null) {
      c.setSelectedId(pending);
    }
  }, [c, isTabActive]);

  /* 详情打开耗时的记账口（ISSUE #4580）：在「选中一条工作流」的点击处理器里
   * 取时刻，详情数据落定时由视图消费（子界面打开：工作流详情·<名称>）。
   * ref 而非 state：时刻是命令式的一次性读数，不参与渲染。 */
  const detailOpenedAtRef = useRef<number | null>(null);
  const handleSelect = (id: string | null) => {
    if (id !== null && id !== c.selectedId) {
      detailOpenedAtRef.current = markSubviewOpenStart();
    }
    c.setSelectedId(id);
  };

  return (
    <WorkspaceFrame>
      <WorkflowLibraryHeader
        modelFilter={c.modelFilter}
        modelTags={c.modelTags}
        onManageModels={() => {
          c.setShowModelManager(true);
        }}
        onModelFilterChange={c.setModelFilter}
        onSortByChange={c.setSortBy}
        onSortDirToggle={() => {
          c.setSortDir(c.sortDir === "asc" ? "desc" : "asc");
        }}
        onSourceFiltersChange={c.setSourceFilters}
        onToggleAnimePack={c.toggleAnimePack}
        onToggleImport={c.toggleImport}
        onTypeFiltersChange={c.setTypeFilters}
        sortBy={c.sortBy}
        sortDir={c.sortDir}
        sourceCounts={c.sourceCounts}
        sourceFilters={c.sourceFilters}
        typeCounts={c.typeCounts}
        typeFilters={c.typeFilters}
      />

      {c.showAnimePack && <AnimeWorkflowPackPanel />}

      {c.showImport && (
        <WorkflowImportPanel
          onClose={c.closeImport}
          onImport={c.importState.handleImport}
          state={c.importState}
        />
      )}

      <DeleteWorkflowModal
        deleting={c.deleting}
        onCancel={c.cancelDelete}
        onConfirm={(id) => {
          void c.confirmDelete(id);
        }}
        pendingDelete={c.pendingDelete}
      />

      {/* 转本地同名冲突差异对比窗口（ISSUE #5659）。 */}
      {c.conflictDialog !== null && (
        <LocalConflictDialog
          conflicts={c.conflictDialog.conflicts}
          name={c.conflictDialog.name}
          onCancel={c.closeConflict}
          onOverwrite={() => {
            void c.resolveConflict("overwrite");
          }}
          onRename={() => {
            void c.resolveConflict("rename");
          }}
          open
        />
      )}
      <OnlineCopyConfirmDialog
        onCancel={c.closeOnlineCopyConfirm}
        onCreateNew={() => {
          void c.resolveOnlineCopyConfirm("create-new");
        }}
        onOverwrite={() => {
          void c.resolveOnlineCopyConfirm("overwrite");
        }}
        open={c.onlineCopyConfirm !== null}
        state={c.onlineCopyConfirm}
      />

      {/* 动作失败提示：只有用户点「重试」才消失（§17.5.4），
       *  否则防抖期内的后台拉取一成功就会把它吞掉。 */}
      {c.actionError !== null && c.actionError !== "" && (
        <div
          className="border-destructive/25 bg-destructive/8 text-destructive flex items-start gap-2 border-b px-5 py-2.5 text-xs"
          role="alert"
        >
          <span className="font-semibold">⚠</span>
          <span className="min-w-0 flex-1">{c.actionError}</span>
          <Button
            className="shrink-0 rounded-md px-2"
            onClick={c.refresh}
            size="xs"
            variant="danger"
          >
            重试
          </Button>
        </div>
      )}

      {c.loadError !== null &&
        c.loadError !== "" &&
        (c.actionError === null || c.actionError === "") && (
          <div
            className="border-warning/25 bg-warning/8 text-warning-strong flex items-start gap-2 border-b px-5 py-2.5 text-xs"
            role="alert"
          >
            <span className="font-semibold">⚠</span>
            <span className="min-w-0 flex-1">{c.loadError}</span>
            {/* #4464：加载失败横幅同样给重试入口（列表非空时的后台刷新失败，
             *  走不到列表那个「空态 + 重试」）。 */}
            <Button
              className="shrink-0 rounded-md px-2"
              onClick={c.refresh}
              size="xs"
              variant="warning"
            >
              重试
            </Button>
          </div>
        )}

      <ResizablePanelGroup className="min-h-0 flex-1" orientation="horizontal">
        {/* react-resizable-panels v4：数值 = 像素、字符串 = 百分比。这里必须用
         * 字符串百分比，否则 v4 把 24/16/45 当像素，列表被夹到 45px（issue #981）。
         * 列表下限 22%（#5058）：16% 时列表只有 ~237px，名称被截成两三个音节，
         * 商业级列表的可扫读性保不住；30% 起步让长名在截断前尽量展开。 */}
        <ResizablePanel defaultSize="30" maxSize="45" minSize="22">
          <WorkflowLibraryList
            /* 拖入 JSON 导入：整片列表侧栏就是投放区（与导入面板同一漏斗）。 */
            batch={{
              applyTags: c.batchApplyTags,
              busy: c.batchBusy,
              clear: c.batchClearSelection,
              deleteSelected: c.batchDeleteSelected,
              downloadManifest: c.batchDownloadManifest,
              selectMany: c.batchSelectMany,
              selectedIds: c.batchSelectedIds,
              selectedRows: c.batchSelectedRows,
              setEnabled: c.batchSetEnabled,
              toggleSelected: c.batchToggleSelected,
            }}
            batchTags={c.modelTags.map((tag) => tag.name)}
            dragActive={c.importState.listDragActive}
            fileErr={c.importState.dropErr}
            loadError={c.loadError}
            loading={c.loading}
            localRootsHint={c.localRootsHint}
            onDragEnter={c.importState.onListDragEnter}
            onDragLeave={c.importState.onListDragLeave}
            onDragOver={c.importState.onListDragOver}
            onDrop={c.importState.onListDrop}
            onImport={c.toggleImport}
            onLoadPending={(pending) => {
              void c.handleLoadPending(pending);
            }}
            onRefresh={c.refresh}
            onSearchChange={c.setSearch}
            onSelect={handleSelect}
            onToggleSelectionMode={() => {
              setBatchSelectionMode((current) => !current);
            }}
            pendingLoading={c.pendingLoading}
            pendingRows={c.pendingRows}
            refreshing={c.refreshing}
            search={c.search}
            selectedId={c.selectedId}
            selectionMode={batchSelectionMode}
            stalled={c.loadStalled}
            workflows={c.workflows}
          />
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize="70" minSize="40">
          {/* `min-w-0` 必须有：详情面板是弹性项，默认 `min-width: auto` 会让它**不
            肯窄于内容的最小宽度**（面板里的画布预览、卡片列都不小），于是整行宽度
            超过窗口、右半部分连同头部按钮一起被根容器的 `overflow-hidden` 裁掉
            ——用户在小屏上「看不到最右侧的内容」就是这个成因。 */}
          <div className="h-full min-w-0 overflow-hidden">
            {/* 首次载入的加载态只落在**右侧详情区**（ISSUE #4073 第 1 条）：
                列表列保持骨架形态；右侧也用骨架（ISSUE #4511：骨架比转圈好，
                形状与路由级加载态的右栏一致），不再整屏转圈。 */}
            {c.loading && c.workflows.length === 0 && c.pendingRows.length === 0 ? (
              <div
                aria-label="正在加载工作流详情"
                className="flex h-full flex-col gap-3 p-4"
                role="status"
              >
                <div className="flex items-center gap-2">
                  <div className="bg-subtle h-6 w-52 rounded-md" />
                  <div className="bg-subtle ml-auto h-7 w-24 rounded-md" />
                </div>
                <div className="border-border-strong flex gap-4 border-b pb-2">
                  {Array.from({ length: 5 }).map((_, index) => (
                    <div className="bg-subtle h-4 w-14 rounded-md" key={index} />
                  ))}
                </div>
                <div className="flex flex-col gap-2 pt-1">
                  {Array.from({ length: 5 }).map((_, index) => (
                    <div className="bg-surface-2 h-9 rounded-lg" key={index} />
                  ))}
                </div>
              </div>
            ) : (
              <WorkflowLibraryDetail
                allModelTags={c.modelTags}
                isBundleBusy={c.isBundleBusy}
                isConvertBusy={c.isConvertBusy}
                isExportBusy={c.isExportBusy}
                isPublishBusy={c.isPublishBusy}
                isResyncBusy={c.isResyncBusy}
                isToggleEnabledBusy={c.isToggleEnabledBusy}
                onConvertToOfficial={(id, name) => {
                  void c.handleConvertToOfficial(id, name);
                }}
                onConvertToOnline={(id, name) => {
                  void c.handleConvertToOnline(id, name);
                }}
                onDelete={c.handleDeleteClick}
                onDownload={(id, name) => {
                  void c.handleDownload(id, name);
                }}
                onEdit={c.handleEdit}
                onExportForLocalEdit={(id, name) => {
                  void c.handleExportForLocalEdit(id, name);
                }}
                onOpenDownloadDir={() => {
                  void c.handleOpenDownloadDir();
                }}
                onPatchModelTags={c.patchModelTags}
                onPatchModes={c.patchModes}
                onPatchParamMap={c.patchParamMap}
                onPatchWorkflowIO={c.patchWorkflowIO}
                onPublishToOnline={(id, name) => {
                  void c.handlePublishToOnline(id, name);
                }}
                onResync={(id, name) => {
                  void c.handleResync(id, name);
                }}
                onToggleEnabled={(id, enabled) => c.handleToggleEnabled(id, enabled)}
                openedAtRef={detailOpenedAtRef}
                workflow={c.selectedRow}
              />
            )}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>

      {/* 编辑器只在真的打开时才挂载（`c.editingId` 非空）。此前它常驻、
       *  靠 `open={false}` 自行返回 `null` —— 但 `dynamic()` 的**分块是在组件
       *  首次渲染时下载的**，于是「打开工作流库」这一步就把 7k 行编辑器的分块
       *  拉了下来，过渡屏（`absolute inset-0`）顺势盖住整条内容列。
       *  按需挂载之后，这一步不发生任何下载；用户点「编辑」时才付这一次代价。 */}
      {c.editingId !== null && (
        <WorkflowCanvasEditor
          onClose={c.handleEditorClose}
          onSave={c.load}
          open
          workflowId={c.editingId}
        />
      )}

      {c.showModelManager && (
        <ModelTagManager
          builtinEditable={c.modelTagBuiltinEditable}
          initialTags={c.modelTags}
          onChanged={c.loadModelTags}
          onClose={() => {
            c.setShowModelManager(false);
          }}
        />
      )}
    </WorkspaceFrame>
  );
};
