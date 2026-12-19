/**
 * 两份工作流 RAW 的**文件级**统一 diff（#6227 / #6246）：与 `workflow-json-diff.ts` 的
 * 语义差异互补 —— 结构化视图只列「节点 / widget / 连线」的变化，文件视图回答
 * 「把两份 JSON 当文件看，git 会怎么显示」。服务端只下发 hunk 与带行号的差异行，
 * 不把两份数 MB 原件都送过线；#6246 起每个 hunk 再带**归属节点 / 顶层字段**，
 * 并把 hunk 拆成左右分栏行（当前文件 ⇄ 对比文件），前端不再靠 `+/-` 猜两侧内容。
 *
 * 纯函数、不碰 React / IO（规范 17 §17 第①层）。
 */

/* #6444 拆件：扫描层住 `-scan`、diff 层住 `-hunks`；本文件留视图层，并按原路径转出。
 * `~/lib/workflow/workflow-file-diff` 的导入面零改动。 */
import { splitWorkflowFileHunks } from "./workflow-file-diff-hunks";
import type {
  WorkflowFileDiff,
  WorkflowFileDiffHunk,
  WorkflowFileDiffLine,
  WorkflowFileDiffNodeRef,
  WorkflowFileSplitRow,
} from "./workflow-file-diff-scan";

export type {
  WorkflowFileDiff,
  WorkflowFileDiffHunk,
  WorkflowFileDiffLine,
  WorkflowFileDiffNodeRef,
  WorkflowFileSplitRow,
} from "./workflow-file-diff-scan";
export {
  MAX_DIFF_LINES,
  countLines,
  nodeIdOf,
  nodeRefOf,
  prettyJson,
} from "./workflow-file-diff-scan";
export { nodeSpansOf, sectionSpansOf } from "./workflow-file-diff-scan";
export { diffWorkflowFiles, hunkOwners, splitWorkflowFileHunks } from "./workflow-file-diff-hunks";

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
