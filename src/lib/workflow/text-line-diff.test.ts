/** 行级文本差异的纯函数用例（#5878 / #6246）。 */
import { describe, expect, it } from "vitest";

import { isLongText, textLineDiff, inlineTextDiff } from "./text-line-diff";

describe("textLineDiff", () => {
  it("两行中间改一行：只列改动行 + 上下文，相同行折叠成 folded 行", () => {
    const before = "A\nB\nC\nD\nE";
    const after = "A\nB\nX\nD\nE";
    const d = textLineDiff(before, after, 1);
    expect(d.rows).toEqual([
      { count: 1, kind: "folded" },
      { afterLine: 2, beforeLine: 2, kind: "context", text: "B" },
      { beforeLine: 3, kind: "removed", text: "C" },
      { afterLine: 3, kind: "added", text: "X" },
      { afterLine: 4, beforeLine: 4, kind: "context", text: "D" },
      { count: 1, kind: "folded" },
    ]);
    expect(d.folded).toBe(2); // 前缀折叠 A、后缀折叠 E
  });

  it("多处改动：中间相同行按上下文窗口折叠，不整段摊开（#6246）", () => {
    const before = ["head", "a1", "a2", "same1", "same2", "same3", "same4", "tail"].join("\n");
    const after = ["head", "b1", "a2", "same1", "same2", "same3", "same4", "TAIL"].join("\n");
    const d = textLineDiff(before, after, 1);
    /* 两处改动之间只保留 1 行上下文，其余相同行折叠。 */
    expect(d.rows.filter((row) => row.kind === "folded").length).toBeGreaterThan(0);
    expect(d.folded).toBeGreaterThan(0);
    const changed = d.rows.filter((row) => row.kind !== "context" && row.kind !== "folded");
    expect(changed).toHaveLength(4); // a1->b1 与 tail->TAIL 各一对
  });

  it("长 markdown 的某一行改动：不摊整段，只给差异行", () => {
    const before = ["# Guide", "", "- link a", "- link b", "- link c", "", "tail"].join("\n");
    const after = ["# Guide", "", "- link a", "- link B", "- link c", "", "tail"].join("\n");
    const d = textLineDiff(before, after, 1);
    expect(d.rows.filter((r) => r.kind === "removed" || r.kind === "added")).toEqual([
      { beforeLine: 4, kind: "removed", text: "- link b" },
      { afterLine: 4, kind: "added", text: "- link B" },
    ]);
    expect(d.folded).toBeGreaterThan(0);
    /* 未改动的标题行最多作为上下文出现，不会整段摊开。 */
    expect(d.rows.filter((r) => r.kind === "context").length).toBeLessThanOrEqual(4);
  });

  it("新增行 / 删除行各自成组", () => {
    expect(textLineDiff("a\nb", "a\nb\nc", 0).rows).toEqual([
      { count: 2, kind: "folded" },
      { afterLine: 3, kind: "added", text: "c" },
    ]);
    expect(textLineDiff("a\nb\nc", "a\nc", 0).rows).toEqual([
      { count: 1, kind: "folded" },
      { beforeLine: 2, kind: "removed", text: "b" },
      { count: 1, kind: "folded" },
    ]);
  });

  it("内容完全一致：folded = 行数、rows 为空", () => {
    expect(textLineDiff("a\nb", "a\nb")).toEqual({ folded: 2, rows: [] });
    expect(textLineDiff("", "")).toEqual({ folded: 0, rows: [] });
  });

  it("CRLF / LF 差异不算改动", () => {
    expect(textLineDiff("a\r\nb", "a\nb")).toEqual({ folded: 2, rows: [] });
  });

  it("空文本 → 有内容：整段是新增行（带行号）", () => {
    expect(textLineDiff("", "x\ny", 0).rows).toEqual([
      { afterLine: 1, kind: "added", text: "x" },
      { afterLine: 2, kind: "added", text: "y" },
    ]);
  });

  it("行尾没有换行也按逻辑行比，不把最后一行误报成删除 + 新增", () => {
    expect(textLineDiff("a\nb", "a\nb\nc", 1).rows).toEqual([
      { count: 1, kind: "folded" },
      { afterLine: 2, beforeLine: 2, kind: "context", text: "b" },
      { afterLine: 3, kind: "added", text: "c" },
    ]);
  });
});

describe("inlineTextDiff", () => {
  it("一行里改一个词：只把改动的词标成 removed / added，其余是 context", () => {
    const parts = inlineTextDiff("the quick brown fox", "the quick red fox");
    expect(parts.filter((part) => part.kind !== "context")).toEqual([
      { kind: "removed", text: "brown" },
      { kind: "added", text: "red" },
    ]);
    expect(parts.map((part) => part.text).join("")).toContain("the quick");
  });

  it("超长相同前缀/后缀截成「前 N 字… + …后 N 字」，只保留改动附近的上下文", () => {
    const prefix = "a".repeat(300);
    const suffix = "b".repeat(300);
    const parts = inlineTextDiff(`${prefix} warm ${suffix}`, `${prefix} deep ${suffix}`, 10);
    const changed = parts.filter((part) => part.kind !== "context");
    expect(changed).toEqual([
      { kind: "removed", text: "warm" },
      { kind: "added", text: "deep" },
    ]);
    for (const part of parts.filter((item) => item.kind === "context")) {
      expect(part.text.length).toBeLessThanOrEqual(11 + 1);
    }
    expect(parts.some((part) => part.text.startsWith("…") || part.text.endsWith("…"))).toBe(true);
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
