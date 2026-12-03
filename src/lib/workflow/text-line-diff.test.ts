/** 行级文本差异的纯函数用例（#5878）。 */
import { describe, expect, it } from "vitest";

import { isLongText, textLineDiff } from "./text-line-diff";

describe("textLineDiff", () => {
  it("两行中间改一行：只列改动行 + 上下文，相同行折叠", () => {
    const before = "A\nB\nC\nD\nE";
    const after = "A\nB\nX\nD\nE";
    const d = textLineDiff(before, after, 1);
    expect(d.rows).toEqual([
      { kind: "context", text: "B" },
      { kind: "removed", text: "C" },
      { kind: "added", text: "X" },
      { kind: "context", text: "D" },
    ]);
    expect(d.folded).toBe(2); // 前缀折叠 A、后缀折叠 E
  });

  it("长 markdown 的某一行改动：不摊整段，只给差异行", () => {
    const before = ["# Guide", "", "- link a", "- link b", "- link c", "", "tail"].join("\n");
    const after = ["# Guide", "", "- link a", "- link B", "- link c", "", "tail"].join("\n");
    const d = textLineDiff(before, after, 1);
    expect(d.rows.filter((r) => r.kind !== "context")).toEqual([
      { kind: "removed", text: "- link b" },
      { kind: "added", text: "- link B" },
    ]);
    expect(d.folded).toBeGreaterThan(0);
  });

  it("新增行 / 删除行各自成组", () => {
    expect(textLineDiff("a\nb", "a\nb\nc", 0).rows).toEqual([{ kind: "added", text: "c" }]);
    expect(textLineDiff("a\nb\nc", "a\nc", 0).rows).toEqual([{ kind: "removed", text: "b" }]);
  });

  it("内容完全一致：folded = 行数、rows 为空", () => {
    expect(textLineDiff("a\nb", "a\nb")).toEqual({ folded: 2, rows: [] });
    expect(textLineDiff("", "")).toEqual({ folded: 0, rows: [] });
  });

  it("CRLF / LF 差异不算改动", () => {
    expect(textLineDiff("a\r\nb", "a\nb")).toEqual({ folded: 2, rows: [] });
  });

  it("空文本 → 有内容：整段是新增行", () => {
    expect(textLineDiff("", "x\ny", 0).rows).toEqual([
      { kind: "added", text: "x" },
      { kind: "added", text: "y" },
    ]);
  });
});

describe("isLongText", () => {
  it("含换行或超过 160 字的字符串才展开行级差异", () => {
    expect(isLongText("short")).toBe(false);
    expect(isLongText("a\nb")).toBe(true);
    expect(isLongText("x".repeat(161))).toBe(true);
    expect(isLongText(123)).toBe(false);
    expect(isLongText(null)).toBe(false);
  });
});
