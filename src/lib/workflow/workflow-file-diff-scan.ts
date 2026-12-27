// #6444 拆件：工作流文件 diff 的**扫描层**（类型契约 + JSON 助手 + 节点/段落行号扫描）。
// 被 diff 层与视图层引用，方向单一、无环。

import { isPlainRecord } from "~/lib/is-record";

export type WorkflowFileDiffLine = {
  /** 有值的行号（新增行的 beforeLine 为 null，删除行的 afterLine 为 null）。 */
  afterLine: number | null;
  beforeLine: number | null;
  kind: "added" | "context" | "meta" | "removed";
  text: string;
};

/** hunk 归属的顶层节点身份（#6246）：让读者知道这段 JSON 属于哪个节点。 */
export type WorkflowFileDiffNodeRef = {
  id: string;
  title?: string | undefined;
  type?: string | undefined;
};

export type WorkflowFileDiffHunk = {
  /** `@@ -a,b +c,d @@`（与 git 同形）。 */
  header: string;
  lines: Array<WorkflowFileDiffLine>;
  /** 与 hunk 行号重叠的 `nodes[]` 项；跨节点边界时可能多条。 */
  nodes: Array<WorkflowFileDiffNodeRef>;
  /** 不在节点内时给顶层字段名（如 `extra`）；`nodes` 非空时不使用。 */
  section?: string;
};

/** 左右分栏的一行（#6246）：`hunk` 行只带头与归属，其余行两侧各自给行号/文本。 */
export type WorkflowFileSplitRow = {
  afterLine: number | null;
  afterText: string | null;
  beforeLine: number | null;
  beforeText: string | null;
  header?: string;
  kind: "added" | "changed" | "context" | "hunk" | "removed";
  nodes?: Array<WorkflowFileDiffNodeRef>;
  section?: string;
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
export const MAX_DIFF_LINES = 20_000;

/** RAW 可能是已解析对象，也可能是 JSON 文本；统一成 pretty JSON 再按行比。 */
export function prettyJson(raw: unknown): string {
  if (typeof raw === "string") {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }
  try {
    return JSON.stringify(raw, null, 2);
  } catch {
    return String(raw);
  }
}

export function countLines(text: string): number {
  return text === "" ? 0 : text.replaceAll("\r\n", "\n").split("\n").length;
}

export function nodeIdOf(node: Record<string, unknown>): string {
  const id = node["id"];
  return typeof id === "string" ? id : typeof id === "number" ? String(id) : "";
}

export function nodeRefOf(node: Record<string, unknown>): WorkflowFileDiffNodeRef | null {
  const id = nodeIdOf(node);
  if (id === "") {
    return null;
  }
  const title = typeof node["title"] === "string" ? node["title"] : undefined;
  const type = typeof node["type"] === "string" ? node["type"] : undefined;
  return {
    id,
    ...(title === undefined ? {} : { title }),
    ...(type === undefined ? {} : { type }),
  };
}

export type NodeSpan = WorkflowFileDiffNodeRef & {
  endLine: number;
  startLine: number;
};

export type SectionSpan = {
  endLine: number;
  name: string;
  startLine: number;
};

/** 每行起始偏移；`lineAt()` 用它二分，避免每个节点都从头数换行。 */
export function lineStartsOf(text: string): Array<number> {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      starts.push(i + 1);
    }
  }
  return starts;
}

export function lineAt(starts: Array<number>, index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= index) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo + 1;
}

/**
 * 扫出 pretty JSON 里 `nodes[]` 每项占的行区间（#6246）。
 *
 * 只认字符串外的大括号/方括号；pretty JSON 的字符串里真换行会被 `JSON.stringify`
 * 转义成 `\n`，所以行首的 `"nodes": [` 不可能藏在某个字符串里。找不到（非法 JSON /
 * 老格式）就回空数组 —— 前端只少一层归属标注，不影响 diff 本身。
 */
/** 解析 `nodes[]` 里一项的 JSON、取出节点引用并压入 span；parse 不开就跳过（只少一条归属）。 */
function pushNodeSpan(input: {
  endIndex: number;
  nodeStart: number;
  nodeStartLine: number;
  spans: Array<NodeSpan>;
  starts: Array<number>;
  text: string;
}): void {
  const { text, nodeStart, nodeStartLine, endIndex, starts, spans } = input;
  const endLine = lineAt(starts, endIndex);
  try {
    const parsed: unknown = JSON.parse(text.slice(nodeStart, endIndex + 1));
    if (isPlainRecord(parsed)) {
      const ref = nodeRefOf(parsed);
      if (ref) {
        spans.push({ ...ref, startLine: nodeStartLine, endLine });
      }
    }
  } catch {
    /* catch-ignore: 单个节点 parse 不开：只少这一条的归属，不影响 diff。 */
  }
}

export function nodeSpansOf(text: string): Array<NodeSpan> {
  const match = /^ {2}"nodes":\s*\[/m.exec(text);
  if (!match) {
    return [];
  }
  const arrayStart = match.index + match[0].lastIndexOf("[");
  const starts = lineStartsOf(text);
  const spans: Array<NodeSpan> = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let nodeStart = -1;
  let nodeStartLine = 0;
  for (let i = arrayStart; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "[" || ch === "{") {
      depth++;
      if (ch === "{" && depth === 2 && nodeStart === -1) {
        nodeStart = i;
        nodeStartLine = lineAt(starts, i);
      }
      continue;
    }
    if (ch === "]" || ch === "}") {
      if (ch === "}" && nodeStart !== -1 && depth === 2) {
        pushNodeSpan({ text, nodeStart, nodeStartLine, endIndex: i, starts, spans });
        nodeStart = -1;
      }
      depth--;
      if (ch === "]" && depth === 0) {
        break;
      }
    }
  }
  return spans;
}

/** 顶层字段（缩进恰好 2 空格）的行区间；hunk 不在任何节点内时用来标 `extra` 等。 */
export function sectionSpansOf(text: string): Array<SectionSpan> {
  const lines = text.split("\n");
  const starts: Array<{ name: string; startLine: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^ {2}"(?<key>[^"]+)":/.exec(lines[i] ?? "");
    if (m) {
      starts.push({ name: m.groups?.["key"] ?? "", startLine: i + 1 });
    }
  }
  return starts.map((entry, index) => ({
    endLine: (starts[index + 1]?.startLine ?? lines.length + 1) - 1,
    name: entry.name,
    startLine: entry.startLine,
  }));
}

/** 一个 hunk 覆盖的节点 / 顶层字段。优先按**改动行**判归属，上下文不把相邻节点/字段算进来。 */
