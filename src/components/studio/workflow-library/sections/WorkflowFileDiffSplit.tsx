"use client";

/** 文件级 JSON diff 的左右分栏视图（#6246）：左「当前文件」、右「对比文件」。 */
import { useMemo } from "react";

import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import {
  splitWorkflowFileHunks,
  type WorkflowFileDiff,
  type WorkflowFileDiffNodeRef,
  type WorkflowFileSplitRow,
} from "~/lib/workflow/workflow-file-diff";
import { inlineTextDiff, type TextInlineDiffPart } from "~/lib/workflow/text-line-diff";
import { clampText } from "~/lib/text-clamp";

/** 单行超过这个长度就折叠：JSON 里的一整段 markdown / prompt 会把两栏一起撑爆。 */
const MAX_LINE_CHARS = 260;

function ownerLabel(nodes: Array<WorkflowFileDiffNodeRef>, section?: string): string {
  if (nodes.length === 0) {
    return section === undefined ? "顶层字段" : `顶层字段：${section}`;
  }
  return `节点：${nodes
    .map((node) => {
      const name = node.title ?? node.type ?? `节点 ${node.id}`;
      return `${name} #${node.id}${node.type === undefined ? "" : ` · ${node.type}`}`;
    })
    .join("、")}`;
}

function splitCellClass(row: WorkflowFileSplitRow, side: "after" | "before"): string {
  if (row.kind === "context") {
    return "text-ink-faint";
  }
  if (side === "before") {
    return row.kind === "added"
      ? "bg-canvas-deep text-ink-fainter"
      : "bg-danger/10 text-danger-strong";
  }
  return row.kind === "removed"
    ? "bg-canvas-deep text-ink-fainter"
    : "bg-success/10 text-success-strong";
}

function marker(row: WorkflowFileSplitRow, side: "after" | "before"): string {
  if (row.kind === "context") {
    return " ";
  }
  if (side === "before") {
    return row.kind === "added" ? " " : "-";
  }
  return row.kind === "removed" ? " " : "+";
}

function InlineParts({
  parts,
  side,
}: {
  parts: Array<TextInlineDiffPart>;
  side: "after" | "before";
}) {
  return (
    <>
      {parts
        .filter((part) => (side === "before" ? part.kind !== "added" : part.kind !== "removed"))
        .map((part, index) => (
          <span
            className={
              part.kind === "context"
                ? ""
                : side === "before"
                  ? "bg-danger/20 text-danger-strong rounded-sm"
                  : "bg-success/20 text-success-strong rounded-sm"
            }
            key={`${part.kind}-${String(index)}`}
          >
            {part.text}
          </span>
        ))}
    </>
  );
}

/** 一行两侧文本：改动行用词级差异标出真正变的词，普通行过长则折叠，避免整屏都是同一条长文。 */
function LineContent({ row, side }: { row: WorkflowFileSplitRow; side: "after" | "before" }) {
  const text = side === "before" ? row.beforeText : row.afterText;
  if (row.kind === "changed") {
    return (
      <InlineParts parts={inlineTextDiff(row.beforeText ?? "", row.afterText ?? "")} side={side} />
    );
  }
  if (text === null) {
    return null;
  }
  return <>{clampText(text, { maxLength: MAX_LINE_CHARS })}</>;
}

/**
 * 把统一 hunk 渲染成两栏：相同行两侧同显、删除只左、增加只右、成对改动两侧各一行。
 * 每个 hunk 头带归属节点 / 顶层字段（#6246），长 diff 在容器内滚动。
 */
export function WorkflowFileDiffSplit({
  compareLabel,
  fileDiff,
}: {
  compareLabel: string;
  fileDiff: WorkflowFileDiff;
}) {
  const rows = useMemo(() => splitWorkflowFileHunks(fileDiff.hunks), [fileDiff.hunks]);

  if (fileDiff.identical) {
    return <p className="text-ink-faint text-xs">两份原始 JSON 完全一致。</p>;
  }
  if (fileDiff.tooLarge) {
    return (
      <p className="text-ink-faint text-xs">
        文件行数超过预算（前 {fileDiff.beforeLines} 行 / 后 {fileDiff.afterLines} 行），
        未计算文件级差异；节点级差异仍可用。
      </p>
    );
  }

  return (
    <div
      className="border-border-subtle bg-canvas-deep overflow-hidden rounded-md border"
      data-testid="workflow-file-split"
    >
      <div className="border-border-subtle bg-canvas-base text-ink-muted text-2xs grid grid-cols-2 border-b leading-tight">
        <p className="min-w-0 px-2 py-1">当前文件 · {fileDiff.beforeLines} 行</p>
        <p className="border-border-subtle min-w-0 border-l px-2 py-1">
          对比文件 · {compareLabel} · {fileDiff.afterLines} 行
        </p>
      </div>
      <div
        className={`${EMBEDDED_SCROLL_MAX_HEIGHT} text-2xs overflow-auto font-mono leading-tight`}
      >
        {rows.map((row, index) =>
          row.kind === "hunk" ? (
            <div
              className="border-border-subtle bg-canvas-base text-ink-muted flex flex-wrap items-baseline gap-x-2 border-y px-2 py-0.5"
              key={`hunk-${String(index)}`}
            >
              <span className="text-info-strong">{row.header}</span>
              <span className="text-ink-faint">{ownerLabel(row.nodes ?? [], row.section)}</span>
            </div>
          ) : (
            <div
              className="grid min-h-[1.4em] grid-cols-[2.5rem_minmax(0,1fr)_2.5rem_minmax(0,1fr)]"
              key={`line-${String(index)}`}
            >
              <span className="text-ink-fainter px-1 text-right select-none">
                {row.beforeLine ?? ""}
              </span>
              <span
                className={`min-w-0 px-1 break-words whitespace-pre-wrap ${splitCellClass(row, "before")}`}
              >
                {marker(row, "before")}
                <LineContent row={row} side="before" />
              </span>
              <span className="border-border-subtle text-ink-fainter border-l px-1 text-right select-none">
                {row.afterLine ?? ""}
              </span>
              <span
                className={`min-w-0 px-1 break-words whitespace-pre-wrap ${splitCellClass(row, "after")}`}
              >
                {marker(row, "after")}
                <LineContent row={row} side="after" />
              </span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}
