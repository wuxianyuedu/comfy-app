"use client";

/**
 * 文件级 JSON diff 的左右分栏视图（#6246）：左「当前文件」、右「对比文件」。
 *
 * 「仅差异 / 完整 JSON」两档（#6353）住在这里而不是再起一个组件：两档是**同一份
 * hunk 的两个投影**（`mergeWorkflowFileFullRows` 只是把被折叠的上下文补回来），
 * 差异取数在纯函数里，渲染也共用这套行样式 —— 起第二个组件等于把行样式抄两遍。
 */
import { useMemo, useState } from "react";
import { Columns2, ListTree } from "lucide-react";

import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { SelectChip } from "~/components/ui/select-chip";
import {
  mergeWorkflowFileFullRows,
  splitWorkflowFileHunks,
  type WorkflowFileDiff,
  type WorkflowFileDiffView,
  type WorkflowFileSplitRow,
} from "~/lib/workflow/workflow-file-diff";
import { clampText } from "~/lib/text-clamp";

import { WorkflowFileDiffUnified } from "./WorkflowFileDiffUnified";
import { diffOwnerLabel, InlineDiffByText, MAX_DIFF_LINE_CHARS } from "./WorkflowFileDiffShared";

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

/** 一行两侧文本：改动行用词级差异标出真正变的词，普通行过长则折叠，避免整屏都是同一条长文。 */
const LineContent = ({ row, side }: { row: WorkflowFileSplitRow; side: "after" | "before" }) => {
  const text = side === "before" ? row.beforeText : row.afterText;
  if (row.kind === "changed") {
    return (
      <InlineDiffByText
        counterpart={side === "before" ? (row.afterText ?? "") : (row.beforeText ?? "")}
        side={side}
        text={side === "before" ? (row.beforeText ?? "") : (row.afterText ?? "")}
      />
    );
  }
  if (text === null) {
    return null;
  }
  return <>{clampText(text, { maxLength: MAX_DIFF_LINE_CHARS })}</>;
};

/**
 * 把统一 hunk 渲染成两栏：相同行两侧同显、删除只左、增加只右、成对改动两侧各一行。
 * 每个 hunk 头带归属节点 / 顶层字段（#6246），长 diff 在容器内滚动。
 */
export const WorkflowFileDiffSplit = ({
  compareLabel,
  fileDiff,
}: {
  compareLabel: string;
  fileDiff: WorkflowFileDiff;
}) => {
  const [view, setView] = useState<WorkflowFileDiffView>("diff");
  const [layout, setLayout] = useState<"split" | "unified">("split");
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

  const hunks = view === "full" ? mergeWorkflowFileFullRows(fileDiff.hunks, fileDiff) : rows;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div aria-label="差异视图" className="flex gap-1" role="radiogroup">
          <SelectChip
            onClick={() => {
              setView("full");
            }}
            selected={view === "full"}
            shape="compact"
          >
            完整 JSON
          </SelectChip>
          <SelectChip
            onClick={() => {
              setView("diff");
            }}
            selected={view === "diff"}
            shape="compact"
          >
            仅差异
          </SelectChip>
        </div>
        <div aria-label="排列方式" className="flex gap-1" role="radiogroup">
          <SelectChip
            onClick={() => {
              setLayout("split");
            }}
            selected={layout === "split"}
            shape="compact"
          >
            <Columns2 aria-hidden="true" data-icon="inline-start" size={12} />
            左右对照
          </SelectChip>
          <SelectChip
            onClick={() => {
              setLayout("unified");
            }}
            selected={layout === "unified"}
            shape="compact"
          >
            <ListTree aria-hidden="true" data-icon="inline-start" size={12} />
            单栏
          </SelectChip>
        </div>
        <span className="text-ink-fainter text-2xs ml-auto">
          {view === "full"
            ? `完整：${String(fileDiff.afterLines)} 行`
            : `仅差异：${String(fileDiff.hunks.length)} 个 hunk`}
        </span>
      </div>
      {layout === "unified" ? (
        <WorkflowFileDiffUnified fileDiff={fileDiff} view={view} />
      ) : (
        <div
          className="border-border-subtle bg-canvas-deep overflow-hidden rounded-md border"
          data-testid="workflow-file-split"
          data-view={view}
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
            {hunks.map((row, index) =>
              row.kind === "hunk" ? (
                <div
                  className="border-border-subtle bg-canvas-base text-ink-muted flex flex-wrap items-baseline gap-x-2 border-y px-2 py-0.5"
                  key={`hunk-${String(index)}`}
                >
                  <span className="text-info-strong">{row.header}</span>
                  <span className="text-ink-faint">
                    {diffOwnerLabel(row.nodes ?? [], row.section)}
                  </span>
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
      )}
    </div>
  );
};
