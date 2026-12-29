import { Pin, Star } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Hint } from "~/components/ui/hint";
import { ListBadge } from "~/components/ui/list-badge";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { cn } from "~/lib/utils";
import type { EncapsulationStatus } from "~/lib/workshop/workshop-encapsulation-status";
import { useWorkflowEncapsulation } from "./hooks/use-workflow-encapsulation";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  isTechnicalName,
  type WorkflowRow,
} from "./workflow-library-config";
import type { WorkflowTreeLayoutId } from "./workflow-tree";

function leafIndentClass(level: number): string {
  if (level >= 3) {
    return "ml-9";
  }
  if (level === 2) {
    return "ml-6";
  }
  return "";
}

/** 行首的批量选择 / 置顶 / 收藏控制区（拆出以压住列表行组件复杂度）。 */
const WorkflowRowControls = ({
  workflowName,
  selectionMode,
  batchSelected,
  onToggleBatch,
  pinned,
  onTogglePin,
  favorite,
  onToggleFavorite,
}: {
  batchSelected: boolean;
  favorite: boolean;
  onToggleBatch?: (() => void) | undefined;
  onToggleFavorite?: (() => void) | undefined;
  onTogglePin?: (() => void) | undefined;
  pinned: boolean;
  selectionMode: boolean;
  workflowName: string;
}) => (
  <>
    {selectionMode && (
      <Checkbox
        aria-label={`选择工作流 ${workflowName}`}
        checked={batchSelected}
        className="shrink-0"
        onCheckedChange={() => {
          onToggleBatch?.();
        }}
        onClick={(event) => {
          event.stopPropagation();
        }}
      />
    )}
    {onTogglePin && (
      <Button
        aria-label={pinned ? `取消置顶 ${workflowName}` : `置顶 ${workflowName}`}
        className={cn(
          "size-6 shrink-0 rounded p-0.5",
          pinned ? "text-primary" : "text-ink-faint hover:text-ink",
        )}
        onClick={(e) => {
          e.stopPropagation();
          onTogglePin();
        }}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Pin
          aria-hidden="true"
          className={pinned ? "fill-current" : ""}
          data-icon="inline-start"
          size={12}
        />
      </Button>
    )}
    {onToggleFavorite && (
      <Button
        aria-label={favorite ? `取消收藏 ${workflowName}` : `收藏 ${workflowName}`}
        className={cn(
          "size-6 shrink-0 rounded p-0.5",
          favorite ? "text-warning" : "text-ink-faint hover:text-ink",
        )}
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite();
        }}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Star
          aria-hidden="true"
          className={favorite ? "fill-current" : ""}
          data-icon="inline-start"
          size={12}
        />
      </Button>
    )}
  </>
);

/** 可执行性 / 封装完备度 / 同步状态徽标组（拆出以压住列表行组件复杂度）。 */
const WorkflowRowStatusBadges = ({
  usable,
  encapsulation,
  canResync,
  missing,
}: {
  canResync: boolean;
  encapsulation: EncapsulationStatus;
  missing: boolean;
  usable: boolean;
}) => (
  <>
    {!usable && (
      <Hint label="没有工作流(RAW)原件 —— 没有可执行内容">
        <ListBadge tone="danger">无可执行内容</ListBadge>
      </Hint>
    )}
    {usable && (
      <Hint
        label={
          encapsulation.ready
            ? `对外参数已配置（${encapsulation.resolvedCount}/${encapsulation.entries.length}）`
            : `对外参数未配置：${encapsulation.missingLabels.join("、") || "提示词口未落到端口"}`
        }
      >
        <ListBadge
          className={encapsulation.ready ? "" : "text-encap-pending bg-warning/12"}
          tone={encapsulation.ready ? "success" : "warning"}
        >
          {encapsulation.ready ? "✓" : "！"}
        </ListBadge>
      </Hint>
    )}
    {canResync && (
      <Hint label={missing ? "本地文件已丢失" : "本地文件有更新"}>
        <ListBadge tone="warning">{missing ? "已丢失" : "有更新"}</ListBadge>
      </Hint>
    )}
  </>
);

type WorkflowListItemProps = {
  batchSelected?: boolean;
  favorite?: boolean;
  /** 当前树按哪个维度分组：分组标题已经说明的维度，行内不再重复徽标。
   *  缺省（快捷区平铺列表）= 不分组，两枚徽标都保留。 */
  layout?: WorkflowTreeLayoutId;
  level?: number;
  onClick: () => void;
  onToggleBatch?: () => void;
  onToggleFavorite?: () => void;
  onTogglePin?: () => void;
  pinned?: boolean;
  selected: boolean;
  selectionMode?: boolean;
  tabIndex?: number;
  workflow: WorkflowRow;
};

/**
 * 树叶子行：名称 + 类型 + 状态徽标 + 来源，全部同一行。徽标一律 `shrink-0`，
 * 名称占剩余宽度（`flex-1` + `min-w-0` + `truncate`）。
 */
export const WorkflowListItem = (props: WorkflowListItemProps) => {
  const {
    workflow,
    selected,
    onClick,
    tabIndex = -1,
    level = 1,
    favorite = false,
    batchSelected = false,
    onToggleBatch,
    selectionMode = false,
    onToggleFavorite,
    pinned = false,
    onTogglePin,
    layout,
  } = props;
  const { usable } = deriveFormatFlags(workflow);
  const { missing, canResync } = deriveSyncFlags(workflow);
  const isTech = isTechnicalName(workflow.name);
  const { status: encapsulation } = useWorkflowEncapsulation({
    io: workflow.workflowIO ?? null,
    paramMap: workflow.paramMap ?? null,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    mode: workflow.defaultMode ?? workflow.taskType ?? null,
  });
  /* 分组标题已经说过的维度，行内不再重复：
   * - 按来源：一级=来源、二级=用途，两枚都已在标题里 → 都不显；
   * - 按用途：一级=用途 → 类型徽标不显，来源徽标仍有信息量 → 留；
   * - 按模型：一级=模型标签，与来源/用途都不同维 → 都留。 */
  const hideSourceTag = layout === "source";
  const hideTaskTypeChip = layout === "source" || layout === "kind";
  /* 叶子卡片的层级靠整张卡片左移表达（不是只把文字右移，否则卡片左缘仍齐平）。
   * 有缩进时改用 `w-auto`：块级元素宽度自动扣掉左外边距，右缘仍贴住列表右边界；
   * 继续保留 `w-full` 会连同外边距一起撑宽、把行尾推出可视区。 */
  const indent = leafIndentClass(level);
  const width = indent === "" ? "w-full" : "w-auto";

  return (
    // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- 可访问名来自可见文字（工作流名 + 徽标）；显式 aria-label 会与可见文字不一致
    <div
      aria-level={level}
      aria-selected={selected}
      className={cn(
        "flex h-auto min-w-0 cursor-pointer flex-col rounded-lg border px-2 py-1.5 text-left font-normal",
        width,
        indent,
        selected
          ? "border-primary/40 from-primary/15 to-accent/10 bg-linear-to-br"
          : "bg-subtle hover:border-border hover:bg-subtle-hover border-transparent",
      )}
      onClick={onClick}
      onKeyDown={
        simpleKeyHandler(["Enter", "Space"], () => {
          onClick();
        }).onKeyDown
      }
      role="treeitem"
      tabIndex={tabIndex}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <WorkflowRowControls
            batchSelected={batchSelected}
            favorite={favorite}
            onToggleBatch={onToggleBatch}
            onToggleFavorite={onToggleFavorite}
            onTogglePin={onTogglePin}
            pinned={pinned}
            selectionMode={selectionMode}
            workflowName={workflow.name}
          />
          <Hint label={workflow.name}>
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-xs leading-tight font-medium",
                isTech ? "text-ink-strong font-mono" : "text-ink-bright",
              )}
            >
              {workflow.name}
            </span>
          </Hint>
          {workflow.taskType && !hideTaskTypeChip && (
            <span className="shrink-0">
              <TaskTypeChip taskType={workflow.taskType} />
            </span>
          )}
          <WorkflowRowStatusBadges
            canResync={canResync}
            encapsulation={encapsulation}
            missing={missing}
            usable={usable}
          />
          {!hideSourceTag && <SourceTag source={workflow.source} />}
        </div>
      </div>
    </div>
  );
};
