/**
 * 两段文本的**行级**差异（#5878 / #6246）：把长文本（如 MarkdownNote 的整段 markdown）
 * 拆成行，做真正的行级 LCS（`diff` 包的 `diffLines`），只把改动行与少量上下文摊出来，
 * 相同行折叠。此前只算公共前缀 / 后缀，一处改动就会把中间整段都列成删除 + 新增，
 * 这是「节点改动看起来一团糟」的直接原因（#6246）。
 *
 * 纯函数、不碰 React / IO（§17 第①层）。
 */
import { diffLines, diffWords } from "diff";

export type TextLineDiffRow =
  | { afterLine: number; kind: "added"; text: string }
  | { beforeLine: number; kind: "removed"; text: string }
  | { afterLine: number; beforeLine: number; kind: "context"; text: string }
  | { count: number; kind: "folded" };

export type TextInlineDiffPart = {
  kind: "added" | "context" | "removed";
  text: string;
};

export type TextLineDiff = {
  /** 折叠掉的相同行总数（展示时提示"省略 N 行相同内容"）。 */
  folded: number;
  rows: Array<TextLineDiffRow>;
};

/** 按换行拆行；空串视为空数组（不是一行空行）。统一 CRLF。 */
function linesOf(text: string): Array<string> {
  if (text === "") {
    return [];
  }
  return text.replaceAll("\r\n", "\n").split("\n");
}

/**
 * `diffLines` 的 chunk 文本 → 行数组。chunk 的末尾换行是分隔符，不是一行空行；
 * 但 chunk 中间的 `\n\n` 真的是一个空行（markdown 段落间距），必须保留。
 */
function chunkLines(value: string): Array<string> {
  if (value === "") {
    return [];
  }
  const normalized = value.replaceAll("\r\n", "\n");
  const parts = normalized.split("\n");
  if (normalized.endsWith("\n")) {
    parts.pop();
  }
  return parts;
}

/**
 * 计算行级差异。`contextLines` 是每个改动点两侧保留的上下文行数；其余相同行折叠成
 * `folded` 行。相同文本返回 `folded = 行数`、rows 为空（调用方据此显示"内容一致"）。
 */
export function textLineDiff(before: string, after: string, contextLines = 2): TextLineDiff {
  const left = before.replaceAll("\r\n", "\n");
  const right = after.replaceAll("\r\n", "\n");
  if (left === right) {
    return { folded: linesOf(left).length, rows: [] };
  }

  const parts = diffLines(
    left === "" || left.endsWith("\n") ? left : `${left}\n`,
    right === "" || right.endsWith("\n") ? right : `${right}\n`,
  );
  const changeIndexes = parts
    .map((part, index) => (part.added || part.removed ? index : -1))
    .filter((index) => index >= 0);
  const firstChange = changeIndexes[0] ?? -1;
  const lastChange = changeIndexes.at(-1) ?? -1;

  const rows: Array<TextLineDiffRow> = [];
  let folded = 0;
  let beforeLine = 1;
  let afterLine = 1;

  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (part === undefined) {
      continue;
    }
    const textLines = chunkLines(part.value);
    if (part.removed) {
      for (const text of textLines) {
        rows.push({ beforeLine, kind: "removed", text });
        beforeLine += 1;
      }
      continue;
    }
    if (part.added) {
      for (const text of textLines) {
        rows.push({ afterLine, kind: "added", text });
        afterLine += 1;
      }
      continue;
    }

    /* 相同行块：按位置决定保留头/尾各几行；中间折叠。 */
    const total = textLines.length;
    let headKeep = 0;
    let tailKeep = 0;
    if (index < firstChange) {
      tailKeep = Math.min(total, contextLines);
    } else if (index > lastChange) {
      headKeep = Math.min(total, contextLines);
    } else {
      headKeep = Math.min(total, contextLines);
      tailKeep = Math.min(total - headKeep, contextLines);
    }
    const foldCount = Math.max(0, total - headKeep - tailKeep);

    for (let i = 0; i < headKeep; i++) {
      rows.push({
        afterLine,
        beforeLine,
        kind: "context",
        text: textLines[i] ?? "",
      });
      beforeLine += 1;
      afterLine += 1;
    }
    if (foldCount > 0) {
      rows.push({ count: foldCount, kind: "folded" });
      folded += foldCount;
      beforeLine += foldCount;
      afterLine += foldCount;
    }
    for (let i = total - tailKeep; i < total; i++) {
      rows.push({
        afterLine,
        beforeLine,
        kind: "context",
        text: textLines[i] ?? "",
      });
      beforeLine += 1;
      afterLine += 1;
    }
  }

  return { folded, rows };
}

/**
 * 一对改动行的**行内**词级差异（#6246）：一行里只改了一个词时，行级差异仍会把整行
 * 摊开（长 prompt 这一行可能有几千字）。这里给出词块，并把过长的相同词块截成
 * 「前 N 字… + …后 N 字」，前端只在改动片段上加红/绿底，读者一眼能定位到词。
 *
 * 返回的是同一串 parts：`removed` 只属于当前值、`added` 只属于对比值、`context` 两侧共有。
 */
export function inlineTextDiff(
  before: string,
  after: string,
  contextChars = 48,
): Array<TextInlineDiffPart> {
  const parts = diffWords(before, after).map((part) => ({
    kind: part.added
      ? ("added" as const)
      : part.removed
        ? ("removed" as const)
        : ("context" as const),
    text: part.value,
  }));
  const out: Array<TextInlineDiffPart> = [];
  for (const part of parts) {
    if (part.kind !== "context" || part.text.length <= contextChars * 2) {
      out.push(part);
      continue;
    }
    out.push({ kind: "context", text: `${part.text.slice(0, contextChars)}…` });
    out.push({ kind: "context", text: `…${part.text.slice(-contextChars)}` });
  }
  return out;
}

/** 这段值是否值得用行级差异展开：含换行且足够长。短值走原来的单行 before → after。 */
export function isLongText(value: unknown): value is string {
  return typeof value === "string" && (value.includes("\n") || value.length > 160);
}
