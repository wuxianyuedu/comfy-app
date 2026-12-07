/**
 * 两份工作流 RAW 的**文件级**统一 diff（#6227）：与 `workflow-json-diff.ts` 的
 * 语义差异互补 —— 结构化视图只列「节点 / widget / 连线」的变化，文件视图回答
 * 「把两份 JSON 当文件看，git 会怎么显示」。服务端只下发 hunk 与带行号的差异行，
 * 不把两份数 MB 原件都送过线。
 *
 * 纯函数、不碰 React / IO（规范 17 §17 第①层）。
 */
import { structuredPatch } from "diff";

export type WorkflowFileDiffLine = {
  /** 有值的行号（新增行的 beforeLine 为 null，删除行的 afterLine 为 null）。 */
  afterLine: number | null;
  beforeLine: number | null;
  kind: "added" | "context" | "meta" | "removed";
  text: string;
};

export type WorkflowFileDiffHunk = {
  /** `@@ -a,b +c,d @@`（与 git 同形）。 */
  header: string;
  lines: Array<WorkflowFileDiffLine>;
};

export type WorkflowFileDiff = {
  afterLines: number;
  beforeLines: number;
  hunks: Array<WorkflowFileDiffHunk>;
  identical: boolean;
  /** 行数超过预算、没有算 diff（不是「无差异」）。 */
  tooLarge: boolean;
};

/** 行数预算：超过就先不比，避免异常大的工作流把服务端拖住。 */
const MAX_DIFF_LINES = 20_000;

/** RAW 可能是已解析对象，也可能是 JSON 文本；统一成 pretty JSON 再按行比。 */
function prettyJson(raw: unknown): string {
  if (typeof raw === "string") {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }
  try {
    return JSON.stringify(raw, null, 2) ?? "";
  } catch {
    return String(raw);
  }
}

function countLines(text: string): number {
  return text === "" ? 0 : text.replaceAll("\r\n", "\n").split("\n").length;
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
    return {
      header: `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@`,
      lines,
    };
  });
  return { afterLines, beforeLines, hunks, identical: false, tooLarge: false };
}
