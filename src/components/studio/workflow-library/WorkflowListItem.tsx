import { Pin, Star } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Hint } from "~/components/ui/hint";
import { ListBadge } from "~/components/ui/list-badge";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { cn } from "~/lib/utils";
import { formatLocalStamp } from "~/lib/time-format";
import { useWorkflowEncapsulation } from "./hooks/use-workflow-encapsulation";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  isTechnicalName,
  type WorkflowRow,
} from "./workflow-library-config";

/** 同名消歧行的路径段：只显示文件名，完整路径进 Hint（#5878）。此前显示末两段
 *  `…/workflows/xxx.json`，在窄侧栏里被截成看不懂的一长串。 */
function shortPathLabel(sourcePath: string | null | undefined): string | null {
  if (typeof sourcePath !== "string" || sourcePath.trim() === "") {
    return null;
  }
  const normalized = sourcePath.replaceAll("\\", "/");
  const parts = normalized.split("/").filter(Boolean);
  return parts.at(-1) ?? normalized;
}

/** 同名消歧行的修改时间：走展示时间格式化的唯一出口，去掉宿主 locale 的长格式。 */
function mtimeLabel(sec: number | null | undefined): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) {
    return null;
  }
  const date = new Date(sec * 1000);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return formatLocalStamp(date);
}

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
}: {
  batchSelected?: boolean;
  favorite?: boolean;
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
  const shortPath = shortPathLabel(workflow.sourcePath);
  const modified = mtimeLabel(workflow.diskMtimeSec ?? workflow.sourceMtimeSec);
  const disambiguate = sameNameCount > 1;

  return (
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
            <ListBadge title={`同名 ${sameNameCount} 份，可通过路径或时间区分`} tone="warning">
              同名 {sameNameCount}
            </ListBadge>
          )}
          {workflow.taskType && (
            <span className="shrink-0">
              <TaskTypeChip taskType={workflow.taskType} />
            </span>
          )}
          {!usable && (
            <ListBadge title="没有工作流(RAW)原件 —— 没有可执行内容" tone="danger">
              无可执行内容
            </ListBadge>
          )}
          {usable && (
            <ListBadge
              className={encapsulation.ready ? "" : "text-encap-pending bg-warning/12"}
              title={
                encapsulation.ready
                  ? `对外参数已配置（${encapsulation.resolvedCount}/${encapsulation.entries.length}）`
                  : `对外参数未配置：${encapsulation.missingLabels.join("、") || "提示词口未落到端口"}`
              }
              tone={encapsulation.ready ? "success" : "warning"}
            >
              {encapsulation.ready ? "✓" : "！"}
            </ListBadge>
          )}
          {canResync && (
            <ListBadge title={missing ? "本地文件已丢失" : "本地文件有更新"} tone="warning">
              {missing ? "已丢失" : "有更新"}
            </ListBadge>
          )}
          <SourceTag source={workflow.source} />
        </div>
        {disambiguate && (shortPath !== null || modified !== null) && (
          <div
            aria-label={`同名工作流区分信息：${[
              shortPath === null ? "" : `文件 ${shortPath}`,
              modified === null ? "" : `修改于 ${modified}`,
              `标识 ${workflow.id.slice(0, 8)}`,
            ]
              .filter(Boolean)
              .join("，")}`}
            className="text-ink-faint text-2xs flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
          >
            {shortPath !== null && (
              <Hint label={`完整路径：${workflow.sourcePath ?? ""}`}>
                <span className="text-ink-muted min-w-0 truncate">
                  文件 <span className="font-mono">{shortPath}</span>
                </span>
              </Hint>
            )}
            {modified !== null && <span className="shrink-0 tabular-nums">修改于 {modified}</span>}
            <span className="shrink-0 font-mono">标识 {workflow.id.slice(0, 8)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
