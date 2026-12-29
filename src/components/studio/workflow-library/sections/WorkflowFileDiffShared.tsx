"use client";

/**
 * 两种文件级 diff 视图（分栏 / 单栏）共用的小件（#6353）：归属标注与词级差异。
 * 两处都要它们，抄一遍就是下一个「同一件事两种写法」—— 而且这两样一改就得两处同改。
 */
import { clampText } from "~/lib/text-clamp";
import type { WorkflowFileDiff, WorkflowFileDiffNodeRef } from "~/lib/workflow/workflow-file-diff";
import { inlineTextDiff, type TextInlineDiffPart } from "~/lib/workflow/text-line-diff";

/** 单行超过这个长度就折叠：JSON 里的一整段 markdown / prompt 会把行高撑爆。 */
export const MAX_DIFF_LINE_CHARS = 260;

export function diffOwnerLabel(nodes: Array<WorkflowFileDiffNodeRef>, section?: string): string {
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

/** 成对改动按词级差异标出真正变的词；另一侧独有的词在本次视图里不显示。 */
const DiffInlineParts = ({
  parts,
  side,
}: {
  parts: Array<TextInlineDiffPart>;
  side: "after" | "before";
}) => {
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
};

/** 直接给两侧文本的便捷形：分栏视图与单栏视图都只拿得到「另一侧 + 这一侧」。 */
export const InlineDiffByText = ({
  counterpart,
  side,
  text,
}: {
  counterpart: string;
  side: "after" | "before";
  text: string;
}) => {
  return <DiffInlineParts parts={inlineTextDiff(counterpart, text)} side={side} />;
};

/** 文件级 diff 的两档失败 / 空态说明（分栏与单栏共用：此前两处各写一份逐字相同的两段）。 */
export const WorkflowFileDiffNotice = ({ fileDiff }: { fileDiff: WorkflowFileDiff }) => {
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
  return null;
};

/** 一行改动的着色档：两侧（分栏）与单侧（单栏）同一张「什么颜色代表什么」的表。 */
export const DIFF_ROW_CLASS = {
  added: "bg-success/10 text-success-strong",
  context: "text-ink-faint",
  removed: "bg-danger/10 text-danger-strong",
} as const;

/** 被折叠（另一侧没有）的那一格：整格暗下去但仍在原位，读者的眼睛知道这里空着。 */
export const DIFF_EMPTY_CELL_CLASS = "bg-canvas-deep text-ink-fainter";

/** 变动行的前后缀标记；上下文行与「这一侧没有」都留一个空格占位（列宽不跳）。 */
export const DIFF_MARKER = { added: "+", context: " ", removed: "-" } as const;

/** hunk 分组头：归属节点 / 顶层字段那一行（两档视图共用）。 */
export const WorkflowDiffHunkHeader = ({
  nodes,
  section,
  text,
}: {
  nodes: Array<WorkflowFileDiffNodeRef>;
  section?: string | undefined;
  text: string;
}) => {
  return (
    <div className="border-border-subtle bg-canvas-base text-ink-muted flex flex-wrap items-baseline gap-x-2 border-y px-2 py-0.5">
      <span className="text-info-strong">{text}</span>
      <span className="text-ink-faint">{diffOwnerLabel(nodes, section)}</span>
    </div>
  );
};

/** 单行文本内容：成对改动走词级差异、其余过长则折叠（两档视图共用）。 */
export const WorkflowDiffLineText = ({
  counterpart,
  side,
  text,
}: {
  counterpart?: string | undefined;
  side: "after" | "before";
  text: string | null;
}) => {
  if (text === null) {
    return null;
  }
  if (counterpart === undefined) {
    return <>{clampText(text, { maxLength: MAX_DIFF_LINE_CHARS })}</>;
  }
  return <InlineDiffByText counterpart={counterpart} side={side} text={text} />;
};
