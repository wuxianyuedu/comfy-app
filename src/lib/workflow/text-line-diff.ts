/**
 * 两段文本的**行级**差异（#5878）：把长文本（如 MarkdownNote 的整段 markdown）
 * 拆成行，折叠首尾相同的行，只把真正不同的行摊出来 —— 对比页签此前用
 * `String(before) → String(after)` 整串 dump，一个字变了也要读两段长文才知道改了哪。
 *
 * 算法：最长公共前缀 / 后缀行 + 中间差异全列（不做行内字符级 diff：markdown 行
 * 动辄几百字，行级已经足够把"改了哪几行"钉住）。纯函数、不碰 React / IO（§17 第①层）。
 */

export type TextLineDiffRow = {
  kind: "context" | "added" | "removed";
  text: string;
};

export type TextLineDiff = {
  /** 折叠掉的首尾相同行数（展示时提示"省略 N 行相同内容"）。 */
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
 * 计算行级差异。`context` 保留 `contextLines` 行上下文，其余相同行折叠进 folded。
 * 相同文本返回 `folded = 行数`、rows 为空（调用方据此显示"内容一致"）。
 */
export function textLineDiff(before: string, after: string, contextLines = 2): TextLineDiff {
  const left = linesOf(before);
  const right = linesOf(after);

  /* 归一化后完全一致：没有差异可摊，整段折叠（调用方显示"内容一致"）。 */
  if (before.replaceAll("\r\n", "\n") === after.replaceAll("\r\n", "\n")) {
    return { folded: left.length, rows: [] };
  }

  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < left.length - prefix &&
    suffix < right.length - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  ) {
    suffix++;
  }

  const rows: Array<TextLineDiffRow> = [];
  const head = Math.min(prefix, contextLines);
  const tail = Math.min(suffix, contextLines);
  /* 前缀上下文取「公共前缀的最后 head 行」（紧挨差异之前），不是开头 head 行。 */
  for (let i = prefix - head; i < prefix; i++) {
    rows.push({ kind: "context", text: left[i] ?? "" });
  }
  for (let i = prefix; i < left.length - suffix; i++) {
    rows.push({ kind: "removed", text: left[i] ?? "" });
  }
  for (let i = prefix; i < right.length - suffix; i++) {
    rows.push({ kind: "added", text: right[i] ?? "" });
  }
  /* 尾部上下文取「公共后缀的前 tail 行」（紧挨差异之后），不是末尾 tail 行。 */
  const tailStart = right.length - suffix;
  for (let i = tailStart; i < tailStart + tail; i++) {
    rows.push({ kind: "context", text: right[i] ?? "" });
  }

  return {
    folded: prefix - head + suffix - tail,
    rows,
  };
}

/** 这段值是否值得用行级差异展开：含换行且足够长。短值走原来的单行 before → after。 */
export function isLongText(value: unknown): value is string {
  return typeof value === "string" && (value.includes("\n") || value.length > 160);
}
