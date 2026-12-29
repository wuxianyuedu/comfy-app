"use client";

import { useEffect, useRef, useState } from "react";

import { useViewTabActive } from "~/components/ui/view-tab-active";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "~/components/ui/resizable";
import { WorkspaceFrame } from "../shell/ViewContainer";
import { markSubviewOpenStart } from "../panels/subview-open-log";
import { takePendingWorkflowOpen } from "~/lib/workflow/workflow-library-open";
import { WorkflowLibraryList } from "./WorkflowLibraryList";
import { WorkflowLibraryDetailPane } from "./WorkflowLibraryDetailPane";
import { WorkflowLibraryChrome } from "./WorkflowLibraryChrome";
import { WorkflowLibraryOverlays } from "./WorkflowLibraryOverlays";
import { useWorkflowLibrary } from "./hooks/use-workflow-library";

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
  /* 外部「打开某条工作流」的一次性请求：目标由
   * `requestWorkflowOpen` 记为 pending 再切视图（库可能是首次挂载，纯广播事件
   * 会丢）；本页签激活时取走并选中，默认落在「编辑对外参数」页签。 */
  const { setSelectedId } = c;
  useEffect(() => {
    if (!isTabActive) {
      return;
    }
    const pending = takePendingWorkflowOpen();
    if (pending !== null) {
      setSelectedId(pending);
    }
  }, [isTabActive, setSelectedId]);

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
      <WorkflowLibraryChrome c={c} />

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
            hasActiveFilters={c.hasActiveFilters}
            libraryEmpty={c.libraryEmpty}
            loadError={c.loadError}
            loading={c.loading}
            localRootsHint={c.localRootsHint}
            onClearFilters={c.clearFilters}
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
        <WorkflowLibraryDetailPane c={c} detailOpenedAtRef={detailOpenedAtRef} />
      </ResizablePanelGroup>

      <WorkflowLibraryOverlays c={c} />
    </WorkspaceFrame>
  );
};
