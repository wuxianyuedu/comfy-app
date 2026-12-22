"use client";

/**
 * 文件级 JSON diff 的左右分栏视图（#6246）：左「当前文件」、右「对比文件」。
 *
 * 「仅差异 / 完整 JSON」两档（#6353）住在这里而不是再起一个组件：两档是**同一份
 * hunk 的两个投影**（`mergeWorkflowFileFullRows` 只是把被折叠的上下文补回来），
 * 差异取数在纯函数里，渲染也共用这套行样式 —— 起第二个组件等于把行样式抄两遍。
 * 与单栏视图共用的那四件（着色表 / 标记 / hunk 头 / 行内容 / 两档说明）在
 * `WorkflowFileDiffShared` 里。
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

import { WorkflowFileDiffUnified } from "./WorkflowFileDiffUnified";
import {
  DIFF_EMPTY_CELL_CLASS,
  DIFF_MARKER,
  DIFF_ROW_CLASS,
  WorkflowDiffHunkHeader,
  WorkflowDiffLineText,
  WorkflowFileDiffNotice,
} from "./WorkflowFileDiffShared";

/** 一侧的格子着色：上下文 / 这一侧没有 / 有改动（表在 `DIFF_ROW_CLASS`）。 */
function splitCellClass(row: WorkflowFileSplitRow, side: "after" | "before"): string {
  if (row.kind === "context") {
    return DIFF_ROW_CLASS.context;
  }
  if (side === "before") {
    return row.kind === "added" ? DIFF_EMPTY_CELL_CLASS : DIFF_ROW_CLASS.removed;
  }
  return row.kind === "removed" ? DIFF_EMPTY_CELL_CLASS : DIFF_ROW_CLASS.added;
}

/** 一侧的标记：上下文留空格、改动行给 +/-、这一侧没有也留空格（列宽不跳）。 */
function marker(row: WorkflowFileSplitRow, side: "after" | "before"): string {
  if (row.kind === "context") {
    return DIFF_MARKER.context;
  }
  if (side === "before") {
    return row.kind === "added" ? DIFF_MARKER.context : DIFF_MARKER.removed;
  }
  return row.kind === "removed" ? DIFF_MARKER.context : DIFF_MARKER.added;
}

/** 一行两侧文本：成对改动走词级差异，普通行过长则折叠。 */
const LineContent = ({ row, side }: { row: WorkflowFileSplitRow; side: "after" | "before" }) => {
  const text = side === "before" ? row.beforeText : row.afterText;
  if (row.kind === "changed") {
    const counterpart = side === "before" ? (row.afterText ?? "") : (row.beforeText ?? "");
    return <WorkflowDiffLineText counterpart={counterpart} side={side} text={text ?? ""} />;
  }
  return <WorkflowDiffLineText side={side} text={text} />;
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

  if (fileDiff.identical || fileDiff.tooLarge) {
    return <WorkflowFileDiffNotice fileDiff={fileDiff} />;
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
                <WorkflowDiffHunkHeader
                  key={`hunk-${String(index)}`}
                  nodes={row.nodes ?? []}
                  section={row.section}
                  text={row.header ?? ""}
                />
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
