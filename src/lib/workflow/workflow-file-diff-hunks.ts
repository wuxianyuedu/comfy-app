// #6444 拆件：工作流文件 diff 的**diff 层**（hunk 归属 + 两份 RAW 的统一 diff + 拆 hunk）。
// 依赖扫描层，方向单一。

import { structuredPatch } from "diff";

import {
  MAX_DIFF_LINES,
  countLines,
  nodeSpansOf,
  prettyJson,
  sectionSpansOf,
} from "./workflow-file-diff-scan";
import type {
  NodeSpan,
  SectionSpan,
  WorkflowFileDiff,
  WorkflowFileDiffHunk,
  WorkflowFileDiffLine,
  WorkflowFileDiffNodeRef,
  WorkflowFileSplitRow,
} from "./workflow-file-diff-scan";

export function hunkOwners({
  afterLines,
  afterNodes,
  afterSections,
  beforeLines,
  beforeNodes,
  beforeSections,
}: {
  afterLines: Array<number>;
  afterNodes: Array<NodeSpan>;
  afterSections: Array<SectionSpan>;
  beforeLines: Array<number>;
  beforeNodes: Array<NodeSpan>;
  beforeSections: Array<SectionSpan>;
}): { nodes: Array<WorkflowFileDiffNodeRef>; section?: string } {
  const byId = new Map<string, WorkflowFileDiffNodeRef>();
  /* 先记 after 侧：同一节点两侧 title/type 变了时，显示「对比文件」的新身份。 */
  for (const span of afterNodes) {
    if (afterLines.some((line) => line >= span.startLine && line <= span.endLine)) {
      byId.set(span.id, { id: span.id, title: span.title, type: span.type });
    }
  }
  for (const span of beforeNodes) {
    if (
      !byId.has(span.id) &&
      beforeLines.some((line) => line >= span.startLine && line <= span.endLine)
    ) {
      byId.set(span.id, { id: span.id, title: span.title, type: span.type });
    }
  }
  if (byId.size > 0) {
    return { nodes: [...byId.values()] };
  }
  const section =
    afterSections.find((s) => afterLines.some((line) => line >= s.startLine && line <= s.endLine))
      ?.name ??
    beforeSections.find((s) => beforeLines.some((line) => line >= s.startLine && line <= s.endLine))
      ?.name;
  return section === undefined ? { nodes: [] } : { nodes: [], section };
}

/**
 * 两份 RAW 的文件级 diff。`identical` 只按归一化行文本判断；行数超预算时
 * `tooLarge: true`，调用方据此说明「文件级差异未算」，不冒充「一致」。
 */
export function diffWorkflowFiles(beforeRaw: unknown, afterRaw: unknown): WorkflowFileDiff {
  const before = prettyJson(beforeRaw);
  const after = prettyJson(afterRaw);
  const beforeLines = countLines(before);
  const afterLines = countLines(after);
  if (beforeLines + afterLines > MAX_DIFF_LINES) {
    return {
      afterLines,
      beforeLines,
      hunks: [],
      identical: before === after,
      tooLarge: true,
    };
  }
  if (before === after) {
    return { afterLines, beforeLines, hunks: [], identical: true, tooLarge: false };
  }
  const beforeNodes = nodeSpansOf(before);
  const afterNodes = nodeSpansOf(after);
  const beforeSections = sectionSpansOf(before);
  const afterSections = sectionSpansOf(after);
  const patch = structuredPatch("before", "after", before, after, undefined, undefined, {
    context: 3,
  });
  const hunks = patch.hunks.map((hunk) => {
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    const lines: Array<WorkflowFileDiffLine> = [];
    for (const line of hunk.lines) {
      const prefix = line.slice(0, 1);
      const text = line.slice(1);
      if (prefix === "+") {
        lines.push({ afterLine: newLine, beforeLine: null, kind: "added", text });
        newLine += 1;
        continue;
      }
      if (prefix === "-") {
        lines.push({ afterLine: null, beforeLine: oldLine, kind: "removed", text });
        oldLine += 1;
        continue;
      }
      if (prefix === "\\") {
        lines.push({ afterLine: null, beforeLine: null, kind: "meta", text });
        continue;
      }
      lines.push({ afterLine: newLine, beforeLine: oldLine, kind: "context", text });
      oldLine += 1;
      newLine += 1;
    }
    const owners = hunkOwners({
      afterLines: lines.flatMap((line) =>
        line.kind === "added" && line.afterLine !== null ? [line.afterLine] : [],
      ),
      afterNodes,
      afterSections,
      beforeLines: lines.flatMap((line) =>
        line.kind === "removed" && line.beforeLine !== null ? [line.beforeLine] : [],
      ),
      beforeNodes,
      beforeSections,
    });
    return {
      header: `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@`,
      ...owners,
      lines,
    };
  });
  return { afterLines, beforeLines, hunks, identical: false, tooLarge: false };
}

/**
 * 把统一 hunk 拆成左右分栏行（#6246）：上下文两侧同显，删除只左、增加只右，
 * 成对的删除/增加合成 `changed` 一行。行号沿用 hunk 里算好的值。
 */
export function splitWorkflowFileHunks(
  hunks: Array<WorkflowFileDiffHunk>,
): Array<WorkflowFileSplitRow> {
  const rows: Array<WorkflowFileSplitRow> = [];
  for (const hunk of hunks) {
    rows.push({
      afterLine: null,
      afterText: null,
      beforeLine: null,
      beforeText: null,
      header: hunk.header,
      kind: "hunk",
      nodes: hunk.nodes,
      ...(hunk.section === undefined ? {} : { section: hunk.section }),
    });
    let index = 0;
    while (index < hunk.lines.length) {
      const line = hunk.lines[index];
      if (line === undefined) {
        break;
      }
      if (line.kind === "context") {
        rows.push({
          afterLine: line.afterLine,
          afterText: line.text,
          beforeLine: line.beforeLine,
          beforeText: line.text,
          kind: "context",
        });
        index += 1;
        continue;
      }
      if (line.kind === "meta") {
        index += 1;
        continue;
      }
      const removed: Array<WorkflowFileDiffLine> = [];
      const added: Array<WorkflowFileDiffLine> = [];
      let current = hunk.lines[index];
      while (current?.kind === "removed") {
        removed.push(current);
        index += 1;
        current = hunk.lines[index];
      }
      while (current?.kind === "added") {
        added.push(current);
        index += 1;
        current = hunk.lines[index];
      }
      const count = Math.max(removed.length, added.length);
      for (let i = 0; i < count; i++) {
        const oldLine = removed[i];
        const newLine = added[i];
        if (oldLine !== undefined && newLine !== undefined) {
          rows.push({
            afterLine: newLine.afterLine,
            afterText: newLine.text,
            beforeLine: oldLine.beforeLine,
            beforeText: oldLine.text,
            kind: "changed",
          });
        } else if (oldLine !== undefined) {
          rows.push({
            afterLine: null,
            afterText: null,
            beforeLine: oldLine.beforeLine,
            beforeText: oldLine.text,
            kind: "removed",
          });
        } else if (newLine !== undefined) {
          rows.push({
            afterLine: newLine.afterLine,
            afterText: newLine.text,
            beforeLine: null,
            beforeText: null,
            kind: "added",
          });
        }
      }
    }
  }
  return rows;
}

/** 「仅差异 / 完整 JSON」两档视图（#6353）。 */
