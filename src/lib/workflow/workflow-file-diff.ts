/**
 * 两份工作流 RAW 的**文件级**统一 diff（#6227 / #6246）：与 `workflow-json-diff.ts` 的
 * 语义差异互补 —— 结构化视图只列「节点 / widget / 连线」的变化，文件视图回答
 * 「把两份 JSON 当文件看，git 会怎么显示」。服务端只下发 hunk 与带行号的差异行，
 * 不把两份数 MB 原件都送过线；#6246 起每个 hunk 再带**归属节点 / 顶层字段**，
 * 并把 hunk 拆成左右分栏行（当前文件 ⇄ 对比文件），前端不再靠 `+/-` 猜两侧内容。
 *
 * 纯函数、不碰 React / IO（规范 17 §17 第①层）。
 */
import { structuredPatch } from "diff";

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
  title?: string;
  type?: string;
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

function nodeIdOf(node: Record<string, unknown>): string {
  const id = node.id;
  return typeof id === "string" ? id : typeof id === "number" ? String(id) : "";
}

function nodeRefOf(node: Record<string, unknown>): WorkflowFileDiffNodeRef | null {
  const id = nodeIdOf(node);
  if (id === "") {
    return null;
  }
  const title = typeof node.title === "string" ? node.title : undefined;
  const type = typeof node.type === "string" ? node.type : undefined;
  return {
    id,
    ...(title === undefined ? {} : { title }),
    ...(type === undefined ? {} : { type }),
  };
}

type NodeSpan = WorkflowFileDiffNodeRef & {
  endLine: number;
  startLine: number;
};

type SectionSpan = {
  endLine: number;
  name: string;
  startLine: number;
};

/** 每行起始偏移；`lineAt()` 用它二分，避免每个节点都从头数换行。 */
function lineStartsOf(text: string): Array<number> {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      starts.push(i + 1);
    }
  }
  return starts;
}

function lineAt(starts: Array<number>, index: number): number {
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
function nodeSpansOf(text: string): Array<NodeSpan> {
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
        const endLine = lineAt(starts, i);
        try {
          const parsed: unknown = JSON.parse(text.slice(nodeStart, i + 1));
          if (isPlainRecord(parsed)) {
            const ref = nodeRefOf(parsed);
            if (ref) {
              spans.push({ ...ref, startLine: nodeStartLine, endLine });
            }
          }
        } catch {
          /* 单个节点 parse 不开：只少这一条的归属，不影响 diff。 */
        }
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
function sectionSpansOf(text: string): Array<SectionSpan> {
  const lines = text.split("\n");
  const starts: Array<{ name: string; startLine: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^ {2}"(?<key>[^"]+)":/.exec(lines[i] ?? "");
    if (m) {
      starts.push({ name: m.groups?.key ?? "", startLine: i + 1 });
    }
  }
  return starts.map((entry, index) => ({
    endLine: (starts[index + 1]?.startLine ?? lines.length + 1) - 1,
    name: entry.name,
    startLine: entry.startLine,
  }));
}

/** 一个 hunk 覆盖的节点 / 顶层字段。优先按**改动行**判归属，上下文不把相邻节点/字段算进来。 */
function hunkOwners({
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
export type WorkflowFileDiffView = "diff" | "full";

/** 完整视图里，编辑器的折叠上下文行数（与 git 的 `-U3` 同档）。 */
const FULL_VIEW_CONTEXT = 3;

/** 两侧都有的行按行号配对；行号来自同一份 pretty JSON，内容相同即同一行。 */
function pairLines(
  before: Array<WorkflowFileDiffLine>,
  after: Array<WorkflowFileDiffLine>,
): Array<WorkflowFileSplitRow> {
  const beforeByNumber = new Map(before.map((line) => [line.beforeLine, line]));
  const used = new Set<number | null>();
  const rows: Array<WorkflowFileSplitRow> = [];
  for (const line of after) {
    const old = beforeByNumber.get(line.afterLine);
    if (old === undefined || old.text !== line.text) {
      continue;
    }
    used.add(line.afterLine);
    rows.push({
      afterLine: line.afterLine,
      afterText: line.text,
      beforeLine: old.beforeLine,
      beforeText: line.text,
      kind: "context",
    });
  }
  for (const line of before) {
    if (line.beforeLine !== null && used.has(line.beforeLine)) {
      continue;
    }
    rows.push({
      afterLine: null,
      afterText: null,
      beforeLine: line.beforeLine,
      beforeText: line.text,
      kind: "removed",
    });
  }
  for (const line of after) {
    if (line.afterLine !== null && used.has(line.afterLine)) {
      continue;
    }
    rows.push({
      afterLine: line.afterLine,
      afterText: line.text,
      beforeLine: null,
      beforeText: null,
      kind: "added",
    });
  }
  return rows.sort(
    (a, b) => (a.beforeLine ?? a.afterLine ?? 0) - (b.beforeLine ?? b.afterLine ?? 0),
  );
}

/**
 * 完整 JSON 视图的分栏行（#6353）：hunk 之外的行同样要出现，否则读者只在两份文件里
 * 看得到「差异那几段 + 每段 3 行上下文」，切到「完整 JSON」与「仅差异」看不出区别。
 *
 * 做法是 `diff` 的对称差集：hunk 里**出现过**的行算已归位，剩下的就是被折叠掉的
 * 上下文。两趟合并后逐行配对，只有两侧文本逐字相同才是 `context`。
 */
export function mergeWorkflowFileFullRows(
  hunks: Array<WorkflowFileDiffHunk>,
  fileDiff: WorkflowFileDiff,
): Array<WorkflowFileSplitRow> {
  if (fileDiff.identical || fileDiff.tooLarge) {
    return [];
  }
  const seenBefore = new Set<number>();
  const seenAfter = new Set<number>();
  const before: Array<WorkflowFileDiffLine> = [];
  const after: Array<WorkflowFileDiffLine> = [];
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "meta") {
        continue;
      }
      /* `context` 两侧都有：两个桶都要收，否则「两侧同一行」在合并视图里
       * 会退化成一条删除 + 一条新增（差异看起来比实际大得多）。 */
      if (line.beforeLine !== null && !seenBefore.has(line.beforeLine)) {
        seenBefore.add(line.beforeLine);
        before.push(line);
      }
      if (line.afterLine !== null && !seenAfter.has(line.afterLine)) {
        seenAfter.add(line.afterLine);
        after.push(line);
      }
    }
  }
  for (let line = 1; line <= fileDiff.beforeLines; line++) {
    if (!seenBefore.has(line)) {
      before.push({ afterLine: null, beforeLine: line, kind: "context", text: "" });
    }
  }
  for (let line = 1; line <= fileDiff.afterLines; line++) {
    if (!seenAfter.has(line)) {
      after.push({ afterLine: line, beforeLine: null, kind: "context", text: "" });
    }
  }
  return pairLines(before, after);
}

/** 折叠段：把「完整视图」里相邻的上下文行压成一条 `⋯ 省略 N 行`。 */
export type WorkflowFileFullItem =
  | { count: number; kind: "folded" }
  | { kind: "row"; row: WorkflowFileSplitRow };

/**
 * 完整视图的分栏行 → 渲染项（#6353）：前后各留 `context` 行上下文、中间压成折叠条，
 * 与 hunk 在合并前后能对上 —— 「这份文件里还有多少没显示」由此可读。
 */
export function foldWorkflowFileFullRows(
  rows: Array<WorkflowFileSplitRow>,
  context: number = FULL_VIEW_CONTEXT,
): Array<WorkflowFileFullItem> {
  const items: Array<WorkflowFileFullItem> = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index];
    if (row === undefined) {
      break;
    }
    if (row.kind !== "context") {
      items.push({ kind: "row", row });
      index += 1;
      continue;
    }
    let end = index;
    while (rows[end]?.kind === "context") {
      end += 1;
    }
    const run = rows.slice(index, end);
    const atStart = index === 0;
    const atEnd = end === rows.length;
    /* 首尾两段贴边，保留的上下文只需一侧；中间段两侧都要留。 */
    const head = atStart ? 0 : context;
    const tail = atEnd ? 0 : context;
    const collapsed = run.length - head - tail;
    if (collapsed <= 0) {
      for (const kept of run) {
        items.push({ kind: "row", row: kept });
      }
    } else {
      for (const kept of run.slice(0, head)) {
        items.push({ kind: "row", row: kept });
      }
      items.push({ count: collapsed, kind: "folded" });
      for (const kept of run.slice(run.length - tail)) {
        items.push({ kind: "row", row: kept });
      }
    }
    index = end;
  }
  return items;
}

/** 单栏视图的渲染项（#6353）：`folded` 是「这里省掉了 N 行相同内容」的折叠条。 */
export type WorkflowFileSingleItem =
  | { count: number; kind: "folded" }
  | { kind: "row"; row: WorkflowFileSingleRow };

/**
 * 单栏视图的一行：`line` 是**这一侧**的行号。两侧同时存在的改动拆成
 * 「改前 / 改后」两条，`counterpart` 带另一侧文本供词级差异用。
 */
export type WorkflowFileSingleRow = {
  /** 成对改动的另一侧文本（只在 `changed` 拆出来的两条上出现）。 */
  counterpart?: string;
  header?: string;
  kind: "added" | "context" | "hunk" | "removed";
  line: number | null;
  nodes?: Array<WorkflowFileDiffNodeRef>;
  section?: string;
  text: string;
};

/** 分栏行 → 单栏行：`changed` 拆成两条（改前 / 改后），其余一行对一行。 */
function toSingleRows(row: WorkflowFileSplitRow): Array<WorkflowFileSingleRow> {
  if (row.kind === "hunk") {
    return [
      {
        kind: "hunk",
        line: null,
        text: row.header ?? "",
        ...(row.nodes === undefined ? {} : { nodes: row.nodes }),
        ...(row.section === undefined ? {} : { section: row.section }),
      },
    ];
  }
  if (row.kind === "context") {
    return [{ kind: "context", line: row.beforeLine, text: row.beforeText ?? "" }];
  }
  if (row.kind === "removed") {
    return [{ kind: "removed", line: row.beforeLine, text: row.beforeText ?? "" }];
  }
  if (row.kind === "added") {
    return [{ kind: "added", line: row.afterLine, text: row.afterText ?? "" }];
  }
  return [
    {
      kind: "removed",
      line: row.beforeLine,
      text: row.beforeText ?? "",
      counterpart: row.afterText ?? "",
    },
    {
      kind: "added",
      line: row.afterLine,
      text: row.afterText ?? "",
      counterpart: row.beforeText ?? "",
    },
  ];
}

/**
 * 单栏视图的渲染项（#6353）：两档共用同一套渲染，区别只有「上下文有没有被折叠掉」——
 * `diff` 档只给 hunk（差异行 + 每段 3 行上下文），`full` 档把整份 JSON 铺开。
 */
export function composeWorkflowFileSingleView({
  fileDiff,
  hunks,
  view,
}: {
  fileDiff: WorkflowFileDiff;
  hunks: Array<WorkflowFileDiffHunk>;
  view: WorkflowFileDiffView;
}): Array<WorkflowFileSingleItem> {
  const rows =
    view === "full" ? mergeWorkflowFileFullRows(hunks, fileDiff) : splitWorkflowFileHunks(hunks);
  const out: Array<WorkflowFileSingleItem> = [];
  for (const item of foldWorkflowFileFullRows(rows)) {
    if (item.kind === "folded") {
      out.push(item);
      continue;
    }
    for (const row of toSingleRows(item.row)) {
      out.push({ kind: "row", row });
    }
  }
  return out;
}
