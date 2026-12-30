"use client";

import type { RefObject } from "react";

import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import type { ModeContract } from "~/lib/workshop/mode-contract-shape";
import type { PendingRow, WorkflowRow } from "./workflow-library-config";
import type { WorkflowTreeLayoutId } from "./workflow-tree";
import type { WorkflowTreeViewId } from "./workflow-library-views";
import type { FlatRow } from "./WorkflowLibraryListParts";
import { WorkflowListStates } from "./WorkflowListStates";
import { WorkflowPendingPane, WorkflowRowSection, WorkflowViewPane } from "./WorkflowQuickAccess";
import { WorkflowTreePane } from "./WorkflowTreePane";
import { WorkflowGridView } from "./WorkflowGridView";

type WorkflowListBodyProps = {
  batch?: WorkflowBatchController | undefined;
  clearRecent: () => void;
  empty: boolean;
  expanded: Record<string, boolean>;
  favoriteRows: Array<WorkflowRow>;
  favorites: Record<string, true>;
  flatRows: ReadonlyArray<FlatRow>;
  hasActiveFilters?: boolean | undefined;
  isFlatView: boolean;
  layout: WorkflowTreeLayoutId;
  loadError: string | null;
  loading: boolean;
  localRootsHint: string | null;
  markRecent: (id: string) => void;
  modeContracts: Array<ModeContract>;
  onClearFilters?: (() => void) | undefined;
  onImport?: (() => void) | undefined;
  onLoadPending?: ((pending: PendingRow) => void) | undefined;
  onRefresh?: (() => void) | undefined;
  onSearchChange: (value: string) => void;
  onSelect: (id: string) => void;
  pendingLoading: Record<string, boolean>;
  pendingRows: Array<PendingRow>;
  pinned: Record<string, true>;
  pinnedRows: Array<WorkflowRow>;
  recentRows: Array<WorkflowRow>;
  scrollRef: RefObject<HTMLDivElement | null>;
  search: string;
  selectedId?: string | null | undefined;
  selectionMode: boolean;
  stalled: boolean;
  toggleBranch: (key: string) => void;
  toggleFavorite: (id: string) => void;
  togglePin: (id: string) => void;
  view: WorkflowTreeViewId;
  viewMode: "list" | "grid";
  workflows: Array<WorkflowRow>;
};

/** 滚动区正文：按空态 / 平铺 / 网格 / 树视图分流（拆出以守住列表组件函数长度）。 */
export const WorkflowListBody = (props: WorkflowListBodyProps) => {
  const {
    batch,
    clearRecent,
    empty,
    expanded,
    favoriteRows,
    favorites,
    flatRows,
    hasActiveFilters = false,
    isFlatView,
    layout,
    loadError,
    loading,
    localRootsHint,
    markRecent,
    modeContracts,
    onClearFilters,
    onImport,
    onLoadPending,
    onRefresh,
    onSearchChange,
    onSelect,
    pendingLoading,
    pendingRows,
    pinned,
    pinnedRows,
    recentRows,
    scrollRef,
    search,
    selectedId,
    selectionMode,
    stalled,
    toggleBranch,
    toggleFavorite,
    togglePin,
    view,
    viewMode,
    workflows,
  } = props;

  if (empty) {
    return (
      <WorkflowListStates
        hasActiveFilters={hasActiveFilters}
        loadError={loadError}
        loading={loading}
        localRootsHint={localRootsHint}
        onClearFilters={onClearFilters}
        onImport={onImport}
        onRefresh={onRefresh}
        onSearchChange={onSearchChange}
        search={search}
        stalled={stalled}
      />
    );
  }
  if (isFlatView) {
    return view === "pending" ? (
      <WorkflowPendingPane
        onLoadPending={(pending) => {
          onLoadPending?.(pending);
        }}
        pendingLoading={pendingLoading}
        pendingRows={pendingRows}
      />
    ) : (
      <WorkflowViewPane
        batch={batch}
        clearRecent={clearRecent}
        favorites={favorites}
        markRecent={markRecent}
        modeContracts={modeContracts}
        onSelect={onSelect}
        pinned={pinned}
        rows={view === "recent" ? recentRows : favoriteRows}
        selectedId={selectedId}
        selectionMode={selectionMode}
        toggleFavorite={toggleFavorite}
        togglePin={togglePin}
        view={view}
      />
    );
  }
  if (viewMode === "grid") {
    return (
      <WorkflowGridView
        batch={batch}
        favorites={favorites}
        markRecent={markRecent}
        modeContracts={modeContracts}
        onSelect={onSelect}
        pinned={pinned}
        selectedId={selectedId}
        selectionMode={selectionMode}
        toggleFavorite={toggleFavorite}
        togglePin={togglePin}
        workflows={workflows}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {/* 「全部」页签在「无已载入但有未载入」时给一句指向未载入页签的提示，
          避免整块空白（其可发现性由未载入页签的计数徽标 + 这一句共同承担）。 */}
      {workflows.length === 0 && pendingRows.length > 0 && (
        <p className="text-ink-faint text-2xs px-2 py-3 leading-relaxed">
          还没有已载入的工作流 —— 切到「未载入」页签载入磁盘上的 {pendingRows.length} 个工作流。
        </p>
      )}
      <WorkflowRowSection
        batch={batch}
        favorites={favorites}
        label="置顶"
        markRecent={markRecent}
        onSelect={onSelect}
        pinned={pinned}
        rows={pinnedRows}
        selectedId={selectedId}
        selectionMode={selectionMode}
        toggleFavorite={toggleFavorite}
        togglePin={togglePin}
      />
      <WorkflowTreePane
        batch={batch}
        expanded={expanded}
        favorites={favorites}
        flatRows={flatRows}
        layout={layout}
        markRecent={markRecent}
        onSelect={onSelect}
        pinned={pinned}
        scrollRef={scrollRef}
        search={search}
        selectedId={selectedId}
        selectionMode={selectionMode}
        toggleBranch={toggleBranch}
        toggleFavorite={toggleFavorite}
        togglePin={togglePin}
      />
    </div>
  );
};
