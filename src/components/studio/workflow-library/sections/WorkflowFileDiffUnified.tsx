"use client";

/**
 * 文件级 JSON diff 的**单栏**视图（#6353）：一条时间线从上往下读，`-` 改前、`+` 改后。
 * 与分栏视图共用同一份 hunk，两档（仅差异 / 完整 JSON）只差上下文有没有被折叠
 * —— 取数全在纯函数 `composeWorkflowFileSingleView` 里，这里只负责画。
 * 行着色 / 标记 / hunk 头 / 行内容四件与分栏视图共用 `WorkflowFileDiffShared`
 * 的同名出口（此前两处各写一份）。
 */
import { useMemo } from "react";

import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import {
  composeWorkflowFileSingleView,
  type WorkflowFileDiff,
  type WorkflowFileDiffView,
  type WorkflowFileSingleRow,
} from "~/lib/workflow/workflow-file-diff";

import {
  DIFF_MARKER,
  DIFF_ROW_CLASS,
  WorkflowDiffHunkHeader,
  WorkflowDiffLineText,
  WorkflowFileDiffNotice,
} from "./WorkflowFileDiffShared";

/** 单栏那一行该着色成什么：删 / 增 / 上下文三档（表在 `DIFF_ROW_CLASS`）。 */
function rowClass(row: WorkflowFileSingleRow): string {
  if (row.kind === "added") {
    return DIFF_ROW_CLASS.added;
  }
  if (row.kind === "removed") {
    return DIFF_ROW_CLASS.removed;
  }
  return DIFF_ROW_CLASS.context;
}

function marker(kind: WorkflowFileSingleRow["kind"]): string {
  if (kind === "added") {
    return DIFF_MARKER.added;
  }
  if (kind === "removed") {
    return DIFF_MARKER.removed;
  }
  return DIFF_MARKER.context;
}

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

  const notice = <WorkflowFileDiffNotice fileDiff={fileDiff} />;
  if (fileDiff.identical || fileDiff.tooLarge) {
    return notice;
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
            <WorkflowDiffHunkHeader
              key={`hunk-${String(index)}`}
              nodes={item.row.nodes ?? []}
              section={item.row.section}
              text={item.row.text}
            />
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
                <WorkflowDiffLineText
                  counterpart={item.row.counterpart}
                  side={item.row.kind === "added" ? "after" : "before"}
                  text={item.row.text}
                />
              </span>
            </div>
          ),
        )}
      </div>
    </div>
  );
};
