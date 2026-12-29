"use client";

// 工作流库行 / 卡片共用的控件与徽标：批量勾选、收藏 / 置顶、状态徽标组。
// 列表行与网格卡片渲染同一份口径，任一侧都不另写一套（规范 §12.18 复用优先）。

import { Pin, Star } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Hint } from "~/components/ui/hint";
import { ListBadge } from "~/components/ui/list-badge";
import { cn } from "~/lib/utils";
import type { EncapsulationStatus } from "~/lib/workshop/workshop-encapsulation-status";

/** 批量选择态的勾选框（可访问名按工作流名报出）。 */
export const WorkflowRowBatchCheckbox = ({
  workflowName,
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle?: (() => void) | undefined;
  workflowName: string;
}) => (
  <Checkbox
    aria-label={`选择工作流 ${workflowName}`}
    checked={checked}
    className="shrink-0"
    onCheckedChange={() => {
      onToggle?.();
    }}
    onClick={(event) => {
      event.stopPropagation();
    }}
  />
);

/** 置顶开关（带可访问名，点它不触发整行 / 整卡的选中）。 */
export const WorkflowRowPinButton = ({
  pinned,
  workflowName,
  onToggle,
}: {
  onToggle: (() => void) | undefined;
  pinned: boolean;
  workflowName: string;
}) => (
  <Button
    aria-label={pinned ? `取消置顶 ${workflowName}` : `置顶 ${workflowName}`}
    className={cn(
      "size-6 shrink-0 rounded p-0.5",
      pinned ? "text-primary" : "text-ink-faint hover:text-ink",
    )}
    onClick={(e) => {
      e.stopPropagation();
      onToggle?.();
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
);

/** 收藏开关（带可访问名，点它不触发整行 / 整卡的选中）。 */
export const WorkflowRowFavoriteButton = ({
  favorite,
  workflowName,
  onToggle,
}: {
  favorite: boolean;
  onToggle: (() => void) | undefined;
  workflowName: string;
}) => (
  <Button
    aria-label={favorite ? `取消收藏 ${workflowName}` : `收藏 ${workflowName}`}
    className={cn(
      "size-6 shrink-0 rounded p-0.5",
      favorite ? "text-warning" : "text-ink-faint hover:text-ink",
    )}
    onClick={(e) => {
      e.stopPropagation();
      onToggle?.();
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
);

/** 行首的批量选择 / 置顶 / 收藏控制区（列表行版：三件同排）。 */
export const WorkflowRowControls = ({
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
      <WorkflowRowBatchCheckbox
        checked={batchSelected}
        onToggle={onToggleBatch}
        workflowName={workflowName}
      />
    )}
    {onTogglePin && (
      <WorkflowRowPinButton onToggle={onTogglePin} pinned={pinned} workflowName={workflowName} />
    )}
    {onToggleFavorite && (
      <WorkflowRowFavoriteButton
        favorite={favorite}
        onToggle={onToggleFavorite}
        workflowName={workflowName}
      />
    )}
  </>
);

/** 可执行性 / 封装完备度 / 同步状态徽标组。 */
export const WorkflowRowStatusBadges = ({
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
