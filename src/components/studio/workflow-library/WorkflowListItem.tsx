import { Pin, Star } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Hint } from "~/components/ui/hint";
import { ListBadge } from "~/components/ui/list-badge";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { cn } from "~/lib/utils";
import { useWorkflowEncapsulation } from "./hooks/use-workflow-encapsulation";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  isTechnicalName,
  type WorkflowRow,
} from "./workflow-library-config";
import type { WorkflowTreeLayoutId } from "./workflow-tree";

/**
 * 树叶子行：名称 + 类型 + 状态徽标 + 来源，全部同一行。徽标一律 `shrink-0`，
 * 名称占剩余宽度（`flex-1` + `min-w-0` + `truncate`）。
 */
export function WorkflowListItem({
  workflow,
  selected,
  onClick,
  sameNameCount,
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
}: {
  batchSelected?: boolean;
  favorite?: boolean;
  /** 当前树按哪个维度分组（#6467）：分组标题已经说明的维度，行内不再重复徽标。
   *  缺省（快捷区平铺列表）= 不分组，两枚徽标都保留。 */
  layout?: WorkflowTreeLayoutId;
  level?: number;
  onClick: () => void;
  onToggleBatch?: () => void;
  onToggleFavorite?: () => void;
  onTogglePin?: () => void;
  pinned?: boolean;
  sameNameCount: number;
  selected: boolean;
  selectionMode?: boolean;
  tabIndex?: number;
  workflow: WorkflowRow;
}) {
  const { usable } = deriveFormatFlags(workflow);
  const { missing, canResync } = deriveSyncFlags(workflow);
  const isTech = isTechnicalName(workflow.name);
  const { status: encapsulation } = useWorkflowEncapsulation({
    io: workflow.workflowIO ?? null,
    paramMap: workflow.paramMap ?? null,
    mode: workflow.defaultMode ?? workflow.taskType ?? null,
  });
  const disambiguate = sameNameCount > 1;
  /* 分组标题已经说过的维度，行内不再重复（#6467）：
   * - 按来源：一级=来源、二级=用途，两枚都已在标题里 → 都不显；
   * - 按用途：一级=用途 → 类型徽标不显，来源徽标仍有信息量 → 留；
   * - 按模型：一级=模型标签，与来源/用途都不同维 → 都留。 */
  const hideSourceTag = layout === "source";
  const hideTaskTypeChip = layout === "source" || layout === "kind";

  return (
    // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- 可访问名来自可见文字（工作流名 + 徽标）；显式 aria-label 会与可见文字不一致（#6153）
    <div
      aria-level={level}
      aria-selected={selected}
      className={cn(
        "flex h-auto w-full min-w-0 cursor-pointer flex-col rounded-lg border px-2 py-1.5 text-left font-normal",
        selected
          ? "border-primary/40 from-primary/15 to-accent/10 bg-linear-to-br"
          : "bg-subtle hover:border-border hover:bg-subtle border-transparent",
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
          {selectionMode && (
            <Checkbox
              aria-label={`选择工作流 ${workflow.name}`}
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
              aria-label={pinned ? `取消置顶 ${workflow.name}` : `置顶 ${workflow.name}`}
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
              aria-label={favorite ? `取消收藏 ${workflow.name}` : `收藏 ${workflow.name}`}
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
          {disambiguate && (
            <Hint label={`同名 ${sameNameCount} 份，文件名 / 修改时间 / 标识见详情`}>
              <ListBadge tone="warning">同名 {sameNameCount}</ListBadge>
            </Hint>
          )}
          {workflow.taskType && !hideTaskTypeChip && (
            <span className="shrink-0">
              <TaskTypeChip taskType={workflow.taskType} />
            </span>
          )}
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
          {!hideSourceTag && <SourceTag source={workflow.source} />}
        </div>
      </div>
    </div>
  );
}
