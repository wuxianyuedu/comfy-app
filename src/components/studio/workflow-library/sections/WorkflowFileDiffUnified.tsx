"use client";

/**
 * 文件级 JSON diff 的**单栏**视图（#6353）：一条时间线从上往下读，`-` 改前、`+` 改后。
 * 与分栏视图共用同一份 hunk，两档（仅差异 / 完整 JSON）只差上下文有没有被折叠
 * —— 取数全在纯函数 `composeWorkflowFileSingleView` 里，这里只负责画。
 */
import { useMemo } from "react";

import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { clampText } from "~/lib/text-clamp";
import {
  composeWorkflowFileSingleView,
  type WorkflowFileDiff,
  type WorkflowFileDiffView,
  type WorkflowFileSingleRow,
} from "~/lib/workflow/workflow-file-diff";

import { diffOwnerLabel, InlineDiffByText, MAX_DIFF_LINE_CHARS } from "./WorkflowFileDiffShared";

function rowClass(row: WorkflowFileSingleRow): string {
  if (row.kind === "added") {
    return "bg-success/10 text-success-strong";
  }
  if (row.kind === "removed") {
    return "bg-danger/10 text-danger-strong";
  }
  return "text-ink-faint";
}

function marker(kind: WorkflowFileSingleRow["kind"]): string {
  if (kind === "added") {
    return "+";
  }
  if (kind === "removed") {
    return "-";
  }
  return " ";
}

/** 成对改动按词级差异标出真正变的词；其余行过长则折叠，避免一条长文占满整屏。 */
const LineText = ({ row }: { row: WorkflowFileSingleRow }) => {
  if (row.counterpart === undefined) {
    return <>{clampText(row.text, { maxLength: MAX_DIFF_LINE_CHARS })}</>;
  }
  return (
    <InlineDiffByText
      counterpart={row.counterpart}
      side={row.kind === "added" ? "after" : "before"}
      text={row.text}
    />
  );
};

export const WorkflowFileDiffUnified = ({
  fileDiff,
  view,
}: {
  fileDiff: WorkflowFileDiff;
  view: WorkflowFileDiffView;
}) => {
  const items = useMemo(
    () => composeWorkflowFileSingleView({ fileDiff, hunks: fileDiff.hunks, view }),
    [fileDiff, view],
  );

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
      data-testid="workflow-file-unified"
      data-view={view}
    >
      <div
        className={`${EMBEDDED_SCROLL_MAX_HEIGHT} text-2xs overflow-auto font-mono leading-tight`}
      >
        {items.map((item, index) =>
          item.kind === "folded" ? (
            <p className="text-ink-fainter px-2 py-px" key={`folded-${String(index)}`}>
              {`⋯ 省略 ${String(item.count)} 行相同内容`}
            </p>
          ) : item.row.kind === "hunk" ? (
            <div
              className="border-border-subtle bg-canvas-base text-ink-muted flex flex-wrap items-baseline gap-x-2 border-y px-2 py-0.5"
              key={`hunk-${String(index)}`}
            >
              <span className="text-info-strong">{item.row.text}</span>
              <span className="text-ink-faint">
                {diffOwnerLabel(item.row.nodes ?? [], item.row.section)}
              </span>
            </div>
          ) : (
            <div
              className="grid min-h-[1.4em] grid-cols-[2.5rem_minmax(0,1fr)]"
              key={`line-${String(index)}`}
            >
              <span className="text-ink-fainter px-1 text-right select-none">
                {item.row.line ?? ""}
              </span>
              <span
                className={`min-w-0 px-1 break-words whitespace-pre-wrap ${rowClass(item.row)}`}
              >
                {marker(item.row.kind)}
                <LineText row={item.row} />
              </span>
            </div>
          ),
        )}
      </div>
    </div>
  );
};
