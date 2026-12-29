"use client";

import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import { useWorkflowTreeStickyHeaders } from "./hooks/use-workflow-tree-sticky";
import { WorkflowListItem } from "./WorkflowListItem";
import {
  handleTreeKeyDown,
  useTreeFocusOnSearch,
  WorkflowTreeBranchRow,
  WorkflowTreePinnedHeaders,
  type FlatRow,
} from "./WorkflowLibraryListParts";
import { pickWorkflowItem } from "./workflow-library-views";
import type { WorkflowTreeLayoutId } from "./workflow-tree";
import { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";

type WorkflowTreePaneProps = {
  batch?: WorkflowBatchController | undefined;
  expanded: Record<string, boolean>;
  favorites: Record<string, true>;
  flatRows: ReadonlyArray<FlatRow>;
  layout: WorkflowTreeLayoutId;
  markRecent: (id: string) => void;
  onSelect: (id: string) => void;
  pinned: Record<string, true>;
  scrollRef: RefObject<HTMLDivElement | null>;
  search: string;
  selectedId?: string | null | undefined;
  selectionMode: boolean;
  toggleBranch: (key: string) => void;
  toggleFavorite: (id: string) => void;
  togglePin: (id: string) => void;
};

/** 「全部」树视图：虚拟列表 + 独立吸顶分组浮层，树内事件与行渲染都收在这里。 */
export const WorkflowTreePane = (props: WorkflowTreePaneProps) => {
  const {
    batch,
    expanded,
    favorites,
    flatRows,
    layout,
    markRecent,
    onSelect,
    pinned,
    scrollRef,
    search,
    selectedId,
    selectionMode,
    toggleBranch,
    toggleFavorite,
    togglePin,
  } = props;
  const { contracts: modeContracts } = useModeContracts();
  const treeRef = useRef<HTMLDivElement | null>(null);
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual useVirtualizer 为已知不兼容 React Compiler 的滚动测量
  const virtualizer = useVirtualizer({
    count: flatRows.length,
    estimateSize: (index) => (flatRows[index]?.kind === "branch" ? 36 : 56),
    getScrollElement: () => scrollRef.current,
    overscan: 8,
  });
  const { pinnedHeaderKeys, syncPinnedHeaders } = useWorkflowTreeStickyHeaders({
    enabled: true,
    flatRows,
    measurements: virtualizer.measurementsCache,
    scrollRef,
    treeRef,
  });
  const pinnedHeaderRows = pinnedHeaderKeys.flatMap((key) => {
    const row = flatRows.find((item) => item.kind === "branch" && item.node.key === key);
    return row?.kind === "branch" ? [row] : [];
  });
  const syncPinnedHeadersRef = useRef(syncPinnedHeaders);
  useEffect(() => {
    syncPinnedHeadersRef.current = syncPinnedHeaders;
  }, [syncPinnedHeaders]);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null) {
      return;
    }
    const handleScroll = () => {
      syncPinnedHeadersRef.current();
    };
    scroll.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      scroll.removeEventListener("scroll", handleScroll);
    };
  }, [scrollRef]);
  useTreeFocusOnSearch(treeRef, search);

  const renderTreeRow = (row: FlatRow) =>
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
        modeContracts={modeContracts}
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
          toggleBranch(row.node.key);
        }}
      />
    );

  return (
    <div
      aria-label="工作流树"
      /* 聚焦环用 `outline` + `outline-offset` 而不是 `ring` + `ring-offset`：
         这颗容器没有底色，`ring-offset` 会在环内垫一圈「透明色」，
         在深色面板上等于把环挖断（表现是聚焦时看不出焦点在哪）。
         outline 不占布局、贴在容器的外边，语义与 `ring` 相同。 */
      className="focus-visible:outline-primary/60 focus-visible:rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        handleTreeKeyDown(event, treeRef.current);
      }}
      ref={treeRef}
      role="tree"
      tabIndex={0}
    >
      <WorkflowTreePinnedHeaders
        expanded={expanded}
        onToggle={toggleBranch}
        rows={pinnedHeaderRows}
      />
      {virtualizer.getVirtualItems().length === 0 && flatRows.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          {flatRows.map((row) => (
            <div key={`${row.kind}:${row.node.key}`}>{renderTreeRow(row)}</div>
          ))}
        </div>
      ) : (
        <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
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
  );
};
