"use client";

import { useMemo, useRef, type DragEventHandler } from "react";

import {
  storageUsageByLocation,
  type PendingRow,
  type WorkflowRow,
} from "./workflow-library-config";

import { WorkflowBatchBar } from "./WorkflowBatchBar";
import { WorkflowListBody } from "./WorkflowListBody";
import { WorkflowListHeader } from "./WorkflowListHeader";
import { buildFlatRows, WorkflowListToolbar } from "./WorkflowLibraryListParts";
import { useWorkflowListUiState } from "./workflow-library-list-state";
import { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import { buildWorkflowTree } from "./workflow-tree";
import type { WorkflowTreeViewId } from "./workflow-library-views";
import { WorkflowViewTabs } from "./WorkflowQuickAccess";

type WorkflowLibraryListProps = {
  batch?: WorkflowBatchController;
  batchTags?: ReadonlyArray<string>;
  dragActive?: boolean;
  fileErr?: string | null;
  hasActiveFilters?: boolean | undefined;
  loadError?: string | null;
  loading?: boolean;
  localRootsHint?: string | null;
  onClearFilters?: (() => void) | undefined;
  onDragEnter?: DragEventHandler<HTMLDivElement>;
  onDragLeave?: DragEventHandler<HTMLDivElement>;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
  /** 空态出口：打开导入工作流面板（与页头同一动作）。 */
  onImport?: () => void;
  onLoadPending?: (pending: PendingRow) => void;
  onRefresh?: () => void;
  onSearchChange: (value: string) => void;
  onSelect: (id: string) => void;
  onToggleSelectionMode?: () => void;
  pendingLoading?: Record<string, boolean>;
  pendingRows?: Array<PendingRow>;
  /** 手动刷新在飞（来自 controller）：工具栏 ↻ 持续转圈并防重复点。 */
  refreshing?: boolean;
  search: string;
  selectedId?: string | null;
  selectionMode?: boolean;
  stalled?: boolean;
  workflows: Array<WorkflowRow>;
};

/**
 * 左侧工作流列表（#5394）：搜索 + **树形清单**（按来源 / 按用途 / 按模型，与
 * 测试模型页同款交互），选中项高亮，右侧详情联动。三态必须可区分（规范 10.5）：
 * 加载中 → 骨架；拉取超时 → 提示「仍在加载」；确实没有 → 引导导入或配置目录。
 */

const recentWorkflowRows = (recents: Array<string>, workflows: Array<WorkflowRow>) => {
  const byId = new Map(workflows.map((row) => [row.id, row]));
  return recents
    .map((id) => byId.get(id))
    .filter((row): row is WorkflowRow => !!row)
    .slice(0, 20);
};
export const WorkflowLibraryList = (props: WorkflowLibraryListProps) => {
  const {
    workflows,
    pendingRows = [],
    batch,
    batchTags = [],
    selectionMode = false,
    onToggleSelectionMode,
    selectedId,
    search,
    hasActiveFilters = false,
    onSearchChange,
    onClearFilters,
    onSelect,
    onLoadPending,
    loading = false,
    stalled = false,
    onRefresh,
    localRootsHint = null,
    loadError = null,
    dragActive = false,
    onDragOver,
    onDragEnter,
    onDragLeave,
    onDrop,
    onImport,
    fileErr = null,
    pendingLoading = {},
    refreshing,
  } = props;
  const empty = workflows.length === 0 && pendingRows.length === 0;
  const {
    clearRecent,
    expanded,
    favorites,
    layout,
    markRecent,
    pinned,
    recents,
    setExpanded,
    setLayout,
    setView,
    setViewMode,
    toggleFavorite,
    togglePin,
    view,
    viewMode,
  } = useWorkflowListUiState();
  const { contracts: modeContracts } = useModeContracts();
  const isFlatView = view !== "all";
  const treeWorkflows = useMemo(
    () => (view === "all" ? workflows.filter((row) => !pinned[row.id]) : workflows),
    [pinned, view, workflows],
  );
  const tree = useMemo(() => buildWorkflowTree(layout, treeWorkflows), [layout, treeWorkflows]);
  const favoriteRows = useMemo(
    () => workflows.filter((row) => favorites[row.id]),
    [favorites, workflows],
  );
  const pinnedRows = useMemo(() => workflows.filter((row) => pinned[row.id]), [pinned, workflows]);
  const recentRows = useMemo(() => recentWorkflowRows(recents, workflows), [recents, workflows]);
  const viewCounts = useMemo<Record<WorkflowTreeViewId, number>>(
    () => ({
      all: workflows.length,
      favorites: favoriteRows.length,
      pending: pendingRows.length,
      recent: recentRows.length,
    }),
    [favoriteRows.length, recentRows.length, workflows.length, pendingRows.length],
  );
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const flatRows = useMemo(() => buildFlatRows(tree, expanded), [expanded, tree]);
  const toggleBranch = (key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? true) }));
  };
  const batchIds = useMemo(() => workflows.map((row) => row.id), [workflows]);
  const storageUsage = useMemo(
    () => storageUsageByLocation(workflows, pendingRows.length),
    [workflows, pendingRows.length],
  );

  return (
    <div
      className={[
        "border-border-subtle bg-panel-deep flex h-full w-full min-w-0 flex-col border-r",
        dragActive ? "outline-info/60 outline-2 -outline-offset-2" : "",
      ].join("")}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <WorkflowListHeader
        empty={empty}
        onSearchChange={onSearchChange}
        onToggleSelectionMode={onToggleSelectionMode}
        search={search}
        selectionMode={selectionMode}
        usage={storageUsage}
      />
      {dragActive && (
        <p
          className="border-info/30 bg-info/10 text-info-strong text-2xs border-b px-3 py-1.5 text-center"
          role="status"
        >
          松开即可读取该工作流 JSON
        </p>
      )}
      {fileErr !== null && fileErr !== "" && (
        <p
          className="border-destructive/25 bg-destructive/8 text-destructive text-2xs border-b px-3 py-1.5"
          role="alert"
        >
          ⚠ {fileErr}
        </p>
      )}
      {selectionMode && batch !== undefined && !empty && (
        <WorkflowBatchBar
          batch={batch}
          currentIds={batchIds}
          onExit={onToggleSelectionMode ?? (() => undefined)}
          tags={batchTags}
        />
      )}

      {!empty && (
        <div className="border-border-subtle shrink-0 px-2 pt-2">
          <WorkflowViewTabs counts={viewCounts} onViewChange={setView} view={view} />
        </div>
      )}
      {!empty && (
        <WorkflowListToolbar
          layout={layout}
          onRefresh={onRefresh}
          refreshing={refreshing}
          setLayout={setLayout}
          setViewMode={setViewMode}
          view={view}
          viewMode={viewMode}
        />
      )}
      {/* `overflow-x-hidden` 是兜底：纵向滚动区里的行一旦超宽（长名 + 一排徽标、
          缩放下的子像素取整），用户会先看到一条横向滚动条再看到内容被裁 —— 而
          这些行本来就该截断 / 换行，横向滚动在这里没有可读的东西（#6221）。 */}
      <div className="flex-1 overflow-x-hidden overflow-y-auto px-1.5 py-1.5" ref={scrollRef}>
        <WorkflowListBody
          batch={batch}
          clearRecent={clearRecent}
          empty={empty}
          expanded={expanded}
          favoriteRows={favoriteRows}
          favorites={favorites}
          flatRows={flatRows}
          hasActiveFilters={hasActiveFilters}
          isFlatView={isFlatView}
          layout={layout}
          loadError={loadError}
          loading={loading}
          localRootsHint={localRootsHint}
          markRecent={markRecent}
          modeContracts={modeContracts}
          onClearFilters={onClearFilters}
          onImport={onImport}
          onLoadPending={onLoadPending}
          onRefresh={onRefresh}
          onSearchChange={onSearchChange}
          onSelect={onSelect}
          pendingLoading={pendingLoading}
          pendingRows={pendingRows}
          pinned={pinned}
          pinnedRows={pinnedRows}
          recentRows={recentRows}
          scrollRef={scrollRef}
          search={search}
          selectedId={selectedId}
          selectionMode={selectionMode}
          stalled={stalled}
          toggleBranch={toggleBranch}
          toggleFavorite={toggleFavorite}
          togglePin={togglePin}
          view={view}
          viewMode={viewMode}
          workflows={workflows}
        />
      </div>

      <div className="border-border-subtle text-ink-fainter text-3xs shrink-0 border-t px-3 py-2">
        共 {workflows.length + pendingRows.length} 个工作流
        {pendingRows.length > 0 ? `（${pendingRows.length} 个未载入）` : ""}
      </div>
    </div>
  );
};
