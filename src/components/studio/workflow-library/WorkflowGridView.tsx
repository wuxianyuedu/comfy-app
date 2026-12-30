"use client";

// 工作流库左栏的网格视图：每张卡片与列表行同口径 —— 批量勾选、收藏 / 置顶、
// 状态徽标（可执行 / 封装完备度 / 同步）、来源与用途本地化标签（不落原始码）。

import { useRef, useState, type KeyboardEvent } from "react";
import { AudioLines, FileJson, Image as ImageIcon, Video } from "lucide-react";

import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import { isKeyIn, KEY } from "~/lib/keyboard";
import { cn } from "~/lib/utils";
import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import { useWorkflowEncapsulationFromContracts } from "./hooks/use-workflow-encapsulation";
import type { ModeContract } from "~/lib/workshop/mode-contract-shape";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  workflowCategoryOf,
  type WorkflowRow,
} from "./workflow-library-config";
import { workflowListReadiness } from "./workflow-list-readiness";
import { pickWorkflowItem } from "./workflow-library-views";
import {
  WorkflowRowBatchCheckbox,
  WorkflowRowFavoriteButton,
  WorkflowRowPinButton,
  WorkflowRowStatusBadges,
} from "./WorkflowRowParts";

/** 用途分类 → 占位块里的图标（按分类给信息量，不再只印原始码的灰块）。 */
const CategoryGlyph = ({ workflow }: { workflow: WorkflowRow }) => {
  const category = workflowCategoryOf(workflow);
  if (category === "video") {
    return <Video aria-hidden className="size-5" size={20} />;
  }
  if (category === "audio") {
    return <AudioLines aria-hidden className="size-5" size={20} />;
  }
  if (category === "image") {
    return <ImageIcon aria-hidden className="size-5" size={20} />;
  }
  return <FileJson aria-hidden className="size-5" size={20} />;
};

/** 网格 listbox 的方向键漫游：单一 Tab 停靠点 + ↑↓（及 ←→）在卡片间移动焦点，Home/End 到首尾。 */
export function handleWorkflowGridKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  root: HTMLDivElement | null,
) {
  if (!root) {
    return;
  }
  const target =
    event.target instanceof HTMLElement ? event.target.closest('[role="option"]') : null;
  if (!(target instanceof HTMLElement) || !root.contains(target)) {
    return;
  }
  const items = [...root.querySelectorAll<HTMLElement>('[role="option"]')];
  const index = items.indexOf(target);
  if (index === -1) {
    return;
  }
  let nextIndex: number;
  if (isKeyIn(event.key, [KEY.ArrowDown, KEY.ArrowRight])) {
    nextIndex = Math.min(items.length - 1, index + 1);
  } else if (isKeyIn(event.key, [KEY.ArrowUp, KEY.ArrowLeft])) {
    nextIndex = Math.max(0, index - 1);
  } else if (isKeyIn(event.key, ["Home"])) {
    nextIndex = 0;
  } else if (isKeyIn(event.key, ["End"])) {
    nextIndex = items.length - 1;
  } else {
    return;
  }
  event.preventDefault();
  items[nextIndex]?.focus();
}

/** 网格里的一张工作流卡：整卡是点击面（同列表行），勾选 / 收藏 / 置顶是卡内控件；
 *  徽标与标签组和列表行同一份（`WorkflowRowStatusBadges` / `TaskTypeChip` / `SourceTag`）。 */
const WorkflowGridCard = ({
  workflow,
  selected,
  batchSelected,
  selectionMode,
  favorite,
  pinned,
  tabIndex,
  onClick,
  onToggleBatch,
  onToggleFavorite,
  onTogglePin,
  modeContracts,
}: {
  batchSelected: boolean;
  favorite: boolean;
  modeContracts: Array<ModeContract>;
  onClick: () => void;
  onToggleBatch: () => void;
  onToggleFavorite: () => void;
  onTogglePin: () => void;
  pinned: boolean;
  selected: boolean;
  selectionMode: boolean;
  tabIndex: number;
  workflow: WorkflowRow;
}) => {
  const { usable } = deriveFormatFlags(workflow);
  const { missing, canResync } = deriveSyncFlags(workflow);
  const { status: encapsulation } = useWorkflowEncapsulationFromContracts(
    {
      io: workflow.workflowIO ?? null,
      paramMap: workflow.paramMap ?? null,
      mode: workflow.defaultMode ?? workflow.taskType,
    },
    modeContracts,
  );
  /* 卡片与列表行同一份就绪口径：对外参数配好了**且**模型挂上了才给绿 ✓。 */
  const readiness = workflowListReadiness({ encapsulation, modelTags: workflow.modelTags });
  return (
    <div
      aria-selected={selected}
      className={cn(
        "flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-lg border p-2 text-left",
        selected
          ? "border-selection-edge bg-selection-tone"
          : "border-border bg-subtle hover:bg-subtle-hover",
      )}
      data-workflow-id={workflow.id}
      onClick={onClick}
      onKeyDown={
        simpleKeyHandler(["Enter", "Space"], () => {
          onClick();
        }).onKeyDown
      }
      role="option"
      tabIndex={tabIndex}
    >
      <div className="from-primary/10 to-accent/20 text-ink-muted relative flex h-20 items-center justify-center rounded-md bg-linear-to-br">
        <CategoryGlyph workflow={workflow} />
        {selectionMode && (
          <span className="bg-panel/85 absolute top-1.5 left-1.5 rounded p-0.5">
            <WorkflowRowBatchCheckbox
              checked={batchSelected}
              onToggle={onToggleBatch}
              workflowName={workflow.name}
            />
          </span>
        )}
        <span className="absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded">
          <WorkflowRowPinButton
            onToggle={onTogglePin}
            pinned={pinned}
            workflowName={workflow.name}
          />
          <WorkflowRowFavoriteButton
            favorite={favorite}
            onToggle={onToggleFavorite}
            workflowName={workflow.name}
          />
        </span>
      </div>
      <TruncatedText className="text-ink-bright min-w-0 truncate text-xs font-medium">
        {workflow.name}
      </TruncatedText>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <WorkflowRowStatusBadges
          canResync={canResync}
          missing={missing}
          readiness={readiness}
          usable={usable}
        />
        {workflow.taskType && <TaskTypeChip taskType={workflow.taskType} />}
        <SourceTag source={workflow.source} />
      </div>
    </div>
  );
};

export const WorkflowGridView = ({
  batch,
  favorites,
  markRecent,
  modeContracts,
  onSelect,
  pinned,
  selectedId,
  selectionMode,
  toggleFavorite,
  togglePin,
  workflows,
}: {
  batch?: WorkflowBatchController | undefined;
  favorites: Record<string, true>;
  markRecent: (id: string) => void;
  modeContracts: Array<ModeContract>;
  onSelect: (id: string) => void;
  pinned: Record<string, true>;
  selectedId?: string | null | undefined;
  selectionMode: boolean;
  toggleFavorite: (id: string) => void;
  togglePin: (id: string) => void;
  workflows: Array<WorkflowRow>;
}) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const activeWorkflowId =
    activeId !== null && workflows.some((workflow) => workflow.id === activeId)
      ? activeId
      : selectedId && workflows.some((workflow) => workflow.id === selectedId)
        ? selectedId
        : (workflows[0]?.id ?? null);
  return (
    <div
      aria-label="工作流网格"
      className="grid grid-cols-2 gap-2"
      onFocus={(event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) {
          return;
        }
        const card = target.closest('[role="option"]');
        const id = card instanceof HTMLElement ? card.dataset["workflowId"] : undefined;
        if (id) {
          setActiveId(id);
        }
      }}
      onKeyDown={(event) => {
        handleWorkflowGridKeyDown(event, gridRef.current);
      }}
      ref={gridRef}
      role="listbox"
      tabIndex={-1}
    >
      {workflows.map((workflow) => (
        <WorkflowGridCard
          batchSelected={batch?.selectedIds.has(workflow.id) ?? false}
          favorite={!!favorites[workflow.id]}
          key={workflow.id}
          modeContracts={modeContracts}
          onClick={() => {
            markRecent(workflow.id);
            pickWorkflowItem(workflow.id, batch, selectionMode, onSelect);
          }}
          onToggleBatch={() => {
            batch?.toggleSelected(workflow.id);
          }}
          onToggleFavorite={() => {
            toggleFavorite(workflow.id);
          }}
          onTogglePin={() => {
            togglePin(workflow.id);
          }}
          pinned={!!pinned[workflow.id]}
          selected={selectedId === workflow.id}
          selectionMode={selectionMode}
          tabIndex={workflow.id === activeWorkflowId ? 0 : -1}
          workflow={workflow}
        />
      ))}
    </div>
  );
};
