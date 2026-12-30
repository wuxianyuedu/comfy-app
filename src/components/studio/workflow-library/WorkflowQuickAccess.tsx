"use client";

// 工作流库左栏「视图页签 + 平铺分组」（#6471）：从 WorkflowLibraryList 拆出，
// 既过文件长度硬闸，也让「置顶 / 最近使用 / 收藏」这类平铺列表有唯一实现。
// 口径对齐测试模型 `ModelTestTree`（#6361 拆页签 / #6440 定口径）。

import { Download, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { SelectChip } from "~/components/ui/select-chip";
import { StatusDot } from "~/components/ui/status-dot";
import type { PendingRow, WorkflowRow } from "./workflow-library-config";
import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import { WorkflowListItem } from "./WorkflowListItem";
import { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import type { ModeContract } from "~/lib/workshop/mode-contract-shape";
import {
  emptyViewHint,
  pickWorkflowItem,
  WORKFLOW_TREE_VIEWS,
  type WorkflowTreeViewId,
} from "./workflow-library-views";

/** 平铺列表（置顶 / 最近使用 / 收藏）渲染一行所需的回调集合。 */
type RowHandlers = {
  batch?: WorkflowBatchController | undefined;
  favorites: Record<string, true>;
  markRecent: (id: string) => void;
  onSelect: (id: string) => void;
  pinned: Record<string, true>;
  selectedId?: string | null | undefined;
  selectionMode?: boolean;
  toggleFavorite: (id: string) => void;
  togglePin: (id: string) => void;
};

/** 视图页签栏：全部 / 最近使用 / 收藏（后两枚带计数）。 */
export const WorkflowViewTabs = ({
  counts,
  onViewChange,
  view,
}: {
  counts: Record<WorkflowTreeViewId, number>;
  onViewChange: (view: WorkflowTreeViewId) => void;
  view: WorkflowTreeViewId;
}) => {
  return (
    <div aria-label="切换工作流视图" className="flex flex-wrap gap-1.5" role="radiogroup">
      {WORKFLOW_TREE_VIEWS.map((item) => (
        <SelectChip
          key={item.id}
          onClick={() => {
            onViewChange(item.id);
          }}
          selected={view === item.id}
          shape="pill"
        >
          {item.label}
          {item.id === "all" ? "" : ` ${String(counts[item.id])}`}
        </SelectChip>
      ))}
    </div>
  );
};

/** 一枚带标题的平铺工作流列表；空则不渲染（不占位）。 */
export const WorkflowRowSection = ({
  label,
  rows,
  ...handlers
}: RowHandlers & { label: string; rows: Array<WorkflowRow> }) => {
  const { contracts: modeContracts } = useModeContracts();
  if (rows.length === 0) {
    return null;
  }
  return (
    <section className="flex flex-col gap-1">
      <p className="text-ink-faint text-2xs px-1 font-medium">{label}</p>
      {rows.map((row) => (
        <WorkflowListItem
          batchSelected={handlers.batch?.selectedIds.has(row.id) ?? false}
          favorite={!!handlers.favorites[row.id]}
          key={`${label}:${row.id}`}
          level={1}
          modeContracts={modeContracts}
          onClick={() => {
            handlers.markRecent(row.id);
            pickWorkflowItem(
              row.id,
              handlers.batch,
              handlers.selectionMode ?? false,
              handlers.onSelect,
            );
          }}
          onToggleBatch={() => {
            handlers.batch?.toggleSelected(row.id);
          }}
          onToggleFavorite={() => {
            handlers.toggleFavorite(row.id);
          }}
          onTogglePin={() => {
            handlers.togglePin(row.id);
          }}
          pinned={!!handlers.pinned[row.id]}
          selected={handlers.selectedId === row.id}
          selectionMode={handlers.selectionMode ?? false}
          tabIndex={-1}
          workflow={row}
        />
      ))}
    </section>
  );
};

/** 「最近使用 / 收藏」视图面板：非空则平铺列出（最近使用带「清除」），空则给该页签的空态。 */
export const WorkflowViewPane = ({
  clearRecent,
  rows,
  view,
  ...handlers
}: RowHandlers & {
  clearRecent: () => void;
  modeContracts?: Array<ModeContract>;
  rows: Array<WorkflowRow>;
  view: WorkflowTreeViewId;
}) => {
  if (rows.length === 0) {
    return (
      <p className="text-ink-faint text-2xs px-2 py-3 leading-relaxed">{emptyViewHint(view)}</p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {view === "recent" && (
        <Button
          className="text-2xs self-start px-2"
          onClick={clearRecent}
          size="xs"
          type="button"
          variant="ghost"
        >
          <Trash2 className="size-4" data-icon="inline-start" />
          清除最近使用
        </Button>
      )}
      <WorkflowRowSection
        label={view === "recent" ? "最近使用" : "收藏"}
        rows={rows}
        {...handlers}
      />
    </div>
  );
};

/** 「未载入」视图面板（#6551）：磁盘扫到但还没载入的工作流，载入动作只挂在右侧按钮上
 *  （整行不可点，沿用既有约定）；无未载入项时给该页签的空态。 */
export const WorkflowPendingPane = ({
  onLoadPending,
  pendingLoading,
  pendingRows,
}: {
  onLoadPending: (pending: PendingRow) => void;
  pendingLoading: Record<string, boolean>;
  pendingRows: Array<PendingRow>;
}) => {
  if (pendingRows.length === 0) {
    return (
      <p className="text-ink-faint text-2xs px-2 py-3 leading-relaxed">
        {emptyViewHint("pending")}
      </p>
    );
  }
  return (
    <div className="border-info/25 bg-info/4 rounded-xl border border-dashed p-2.5">
      <p className="text-info-strong text-3xs mb-2 flex items-center gap-1.5 font-medium">
        <StatusDot sizeClass="size-1.5" state="probing" />
        未载入的磁盘工作流（{pendingRows.length}）
      </p>
      <ul className="flex flex-col gap-1">
        {pendingRows.map((pending) => {
          const loadingPending = pendingLoading[pending.id] === true;
          return (
            <li key={pending.id}>
              <div className="border-border-subtle bg-subtle flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2">
                <Hint label={pending.name}>
                  <span className="text-ink-strong text-2xs truncate">{pending.name}</span>
                </Hint>
                <Hint label={`载入「${pending.name}」`} wrap>
                  <Button
                    className="text-3xs h-auto shrink-0 gap-1 rounded-md px-2 py-1 whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={loadingPending}
                    onClick={() => {
                      onLoadPending(pending);
                    }}
                    variant="info"
                  >
                    <Download className="size-3" data-icon="inline-start" />
                    {loadingPending ? "载入中…" : "载入"}
                  </Button>
                </Hint>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
