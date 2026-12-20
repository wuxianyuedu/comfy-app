"use client";

/**
 * 两种文件级 diff 视图（分栏 / 单栏）共用的小件（#6353）：归属标注与词级差异。
 * 两处都要它们，抄一遍就是下一个「同一件事两种写法」—— 而且这两样一改就得两处同改。
 */
import type { WorkflowFileDiffNodeRef } from "~/lib/workflow/workflow-file-diff";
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
