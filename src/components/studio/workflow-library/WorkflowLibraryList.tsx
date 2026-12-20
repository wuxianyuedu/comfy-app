"use client";

import { useEffect, useMemo, useRef, type DragEventHandler, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import {
  storageUsageByLocation,
  type PendingRow,
  type WorkflowRow,
} from "./workflow-library-config";

import { WorkflowListItem } from "./WorkflowListItem";
import { WorkflowBatchBar } from "./WorkflowBatchBar";
import { WorkflowListHeader } from "./WorkflowListHeader";
import { WorkflowListStates } from "./WorkflowListStates";
import {
  handleTreeKeyDown,
  WorkflowGridView,
  WorkflowListToolbar,
  WorkflowTreeBranchRow,
} from "./WorkflowLibraryListParts";
import { useWorkflowListUiState } from "./workflow-library-list-state";
import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import { buildWorkflowTree, type WorkflowTreeNode } from "./workflow-tree";
import { pickWorkflowItem, type WorkflowTreeViewId } from "./workflow-library-views";
import {
  WorkflowPendingPane,
  WorkflowRowSection,
  WorkflowViewPane,
  WorkflowViewTabs,
} from "./WorkflowQuickAccess";

type WorkflowLibraryListProps = {
  batch?: WorkflowBatchController;
  batchTags?: ReadonlyArray<string>;
  dragActive?: boolean;
  fileErr?: string | null;
  loadError?: string | null;
  loading?: boolean;
  localRootsHint?: string | null;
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
export const WorkflowLibraryList = ({
  workflows,
  pendingRows = [],
  batch,
  batchTags = [],
  selectionMode = false,
  onToggleSelectionMode,
  selectedId,
  search,
  onSearchChange,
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
}: WorkflowLibraryListProps) => {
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
  /* 「全部」视图里置顶项单独成组（见 WorkflowRowSection），树只排未置顶的，
   * 免得同一行在置顶组和分组里各出现一遍（#6471）。其余视图渲染平铺列表，树不参与。 */
  const isFlatView = view !== "all";
  const treeWorkflows = useMemo(
    () => (view === "all" ? workflows.filter((row) => !pinned[row.id]) : workflows),
    [pinned, view, workflows],
  );
  const tree = useMemo(() => buildWorkflowTree(layout, treeWorkflows), [layout, treeWorkflows]);
  /* 两个落点各自装了什么（#5686）：徽标旁那两行简述的数据来源。 */
  const usage = useMemo(() => storageUsageByLocation(workflows), [workflows]);
  const favoriteRows = useMemo(
    () => workflows.filter((row) => favorites[row.id]),
    [favorites, workflows],
  );
  const pinnedRows = useMemo(() => workflows.filter((row) => pinned[row.id]), [pinned, workflows]);
  const recentRows = useMemo(() => {
    const byId = new Map(workflows.map((row) => [row.id, row]));
    return recents
      .map((id) => byId.get(id))
      .filter((row): row is WorkflowRow => !!row)
      .slice(0, 20);
  }, [recents, workflows]);
  /* 视图页签计数：全部 = 工作流总数；最近使用 / 收藏 = 各自平铺列表的行数；
   * 未载入（#6551）= 磁盘扫到但未载入的占位行数。 */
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
  const flatRows = useMemo(() => {
    const rows: Array<
      | { depth: number; kind: "branch"; node: WorkflowTreeNode }
      | { depth: number; kind: "empty"; node: WorkflowTreeNode }
      | { depth: number; kind: "leaf"; node: WorkflowTreeNode; workflow: WorkflowRow }
    > = [];
    const walk = (nodes: Array<WorkflowTreeNode>, depth: number) => {
      for (const node of nodes) {
        const workflow = node.workflow;
        if (workflow !== undefined) {
          rows.push({ depth, kind: "leaf", node, workflow });
          continue;
        }
        const open = expanded[node.key] ?? true;
        rows.push({ depth, kind: "branch", node });
        if (open) {
          if (node.children.length === 0) {
            /* 按来源的三大类恒定渲染（#5869）：空类给一行占位，而不是一个
             * 展开后啥都没有的标题 —— 那会被读成「折叠坏了」。 */
            rows.push({ depth: depth + 1, kind: "empty", node });
          } else {
            walk(node.children, depth + 1);
          }
        }
      }
    };
    walk(tree, 0);
    return rows;
  }, [expanded, tree]);
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual useVirtualizer 为已知不兼容 React Compiler 的滚动测量
  const virtualizer = useVirtualizer({
    count: flatRows.length,
    estimateSize: (index) => (flatRows[index]?.kind === "branch" ? 36 : 56),
    getScrollElement: () => scrollRef.current,
    overscan: 8,
  });
  const treeRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!search) {
      return;
    }
    const root = treeRef.current;
    if (!root) {
      return;
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!active || !root.contains(active)) {
      return;
    }
    const first = root.querySelector<HTMLElement>('[role="treeitem"]');
    first?.focus();
  }, [search]);
  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    handleTreeKeyDown(event, treeRef.current);
  };
  const renderTreeRow = (row: (typeof flatRows)[number]) =>
    row.kind === "empty" ? (
      <div
        className="text-ink-faint text-2xs py-1.5 pl-7"
        data-slot="tree-empty"
        key={`${row.node.key}:empty`}
      >
        暂无工作流
      </div>
    ) : row.kind === "leaf" ? (
      <WorkflowListItem
        batchSelected={batch?.selectedIds.has(row.workflow.id) ?? false}
        favorite={!!favorites[row.workflow.id]}
        layout={layout}
        level={row.depth + 1}
        onClick={() => {
          markRecent(row.workflow.id);
          pickWorkflowItem(row.workflow.id, batch, selectionMode, onSelect);
        }}
        onToggleBatch={() => {
          batch?.toggleSelected(row.workflow.id);
        }}
        onToggleFavorite={() => {
          toggleFavorite(row.workflow.id);
        }}
        onTogglePin={() => {
          togglePin(row.workflow.id);
        }}
        pinned={!!pinned[row.workflow.id]}
        selected={selectedId === row.workflow.id}
        selectionMode={selectionMode}
        tabIndex={-1}
        workflow={row.workflow}
      />
    ) : (
      <WorkflowTreeBranchRow
        depth={row.depth}
        expanded={expanded[row.node.key] ?? true}
        node={row.node}
        onToggle={() => {
          setExpanded((prev) => ({ ...prev, [row.node.key]: !(prev[row.node.key] ?? true) }));
        }}
      />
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
        usage={usage}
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
          currentIds={workflows.map((row) => row.id)}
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
        {empty ? (
          <WorkflowListStates
            loadError={loadError}
            loading={loading}
            localRootsHint={localRootsHint}
            onImport={onImport}
            onRefresh={onRefresh}
            onSearchChange={onSearchChange}
            search={search}
            stalled={stalled}
          />
        ) : isFlatView ? (
          view === "pending" ? (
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
              onSelect={onSelect}
              pinned={pinned}
              rows={view === "recent" ? recentRows : favoriteRows}
              selectedId={selectedId}
              selectionMode={selectionMode}
              toggleFavorite={toggleFavorite}
              togglePin={togglePin}
              view={view}
            />
          )
        ) : viewMode === "grid" ? (
          <WorkflowGridView
            markRecent={markRecent}
            onSelect={onSelect}
            selectedId={selectedId}
            workflows={workflows}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {/* 「全部」页签在「无已载入但有未载入」时给一句指向未载入页签的提示，
                避免整块空白（#5634 的可发现性由未载入页签的计数徽标 + 这一句共同承担）。 */}
            {workflows.length === 0 && pendingRows.length > 0 && (
              <p className="text-ink-faint text-2xs px-2 py-3 leading-relaxed">
                还没有已载入的工作流 —— 切到「未载入」页签载入磁盘上的 {pendingRows.length}{" "}
                个工作流。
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
            <div
              aria-label="工作流树"
              /* 聚焦环用 `outline` + `outline-offset` 而不是 `ring` + `ring-offset`：
                 这颗容器没有底色，`ring-offset` 会在环内垫一圈「透明色」，
                 在深色面板上等于把环挖断（表现是聚焦时看不出焦点在哪）。
                 outline 不占布局、贴在容器的外边，语义与 `ring` 相同。 */
              className="focus-visible:outline-primary/60 focus-visible:rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
              onKeyDown={onTreeKeyDown}
              ref={treeRef}
              role="tree"
              tabIndex={0}
            >
              {virtualizer.getVirtualItems().length === 0 && flatRows.length > 0 ? (
                <div className="flex flex-col gap-0.5">
                  {flatRows.map((row) => (
                    <div key={`${row.kind}:${row.node.key}`}>{renderTreeRow(row)}</div>
                  ))}
                </div>
              ) : (
                <div
                  className="relative w-full"
                  style={{ height: `${virtualizer.getTotalSize()}px` }}
                >
                  {virtualizer.getVirtualItems().map((virtualRow) => {
                    const row = flatRows[virtualRow.index];
                    if (!row) {
                      return null;
                    }
                    return (
                      <div
                        className="absolute top-0 left-0 w-full pb-0.5"
                        data-index={virtualRow.index}
                        key={`${row.kind}:${row.node.key}`}
                        ref={virtualizer.measureElement}
                        style={{ transform: `translateY(${virtualRow.start}px)` }}
                      >
                        {renderTreeRow(row)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="border-border-subtle text-ink-fainter text-3xs shrink-0 border-t px-3 py-2">
        共 {workflows.length + pendingRows.length} 个工作流
        {pendingRows.length > 0 ? `（${pendingRows.length} 个未载入）` : ""}
      </div>
    </div>
  );
};
