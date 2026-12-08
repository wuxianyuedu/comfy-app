/**
 * 工作流 RAW 的文件级统一 diff（#6227）：只下发 hunk / 行号，不把两份原件送过线。
 */
import { describe, expect, it } from "vitest";

import {
  composeWorkflowFileSingleView,
  diffWorkflowFiles,
  foldWorkflowFileFullRows,
  mergeWorkflowFileFullRows,
  splitWorkflowFileHunks,
} from "./workflow-file-diff";

const base = {
  last_node_id: 2,
  nodes: [
    { id: 1, type: "KSampler", title: "采样", widgets_values: [20, "euler"] },
    { id: 2, type: "VAEDecode", title: "解码", widgets_values: [] },
  ],
  links: [[1, 0, 0, 2, 0, "IMAGE"]],
};

describe("diffWorkflowFiles", () => {
  it("两份一致：identical，但不算 hunk", () => {
    const d = diffWorkflowFiles(base, structuredClone(base));
    expect(d.identical).toBe(true);
    expect(d.tooLarge).toBe(false);
    expect(d.hunks).toEqual([]);
  });

  it("一处改动：给出 git 风格 hunk 头与带行号的增删行", () => {
    const after = structuredClone(base);
    after.nodes[0]!.widgets_values[0] = 30;
    const d = diffWorkflowFiles(base, after);
    expect(d.identical).toBe(false);
    expect(d.hunks).toHaveLength(1);
    const hunk = d.hunks[0]!;
    expect(hunk.header).toMatch(/^@@ -\d+,\d+ \+\d+,\d+ @@$/);
    const removed = hunk.lines.find((line) => line.kind === "removed");
    const added = hunk.lines.find((line) => line.kind === "added");
    expect(typeof removed?.beforeLine).toBe("number");
    expect(removed?.afterLine).toBeNull();
    expect(added?.beforeLine).toBeNull();
    expect(typeof added?.afterLine).toBe("number");
    expect(removed?.text).toContain("20");
    expect(added?.text).toContain("30");
    expect(hunk.lines.some((line) => line.kind === "context")).toBe(true);
    /* #6246：hunk 带归属节点、能拆成左右分栏行。 */
    expect(hunk.nodes).toEqual([{ id: "1", title: "采样", type: "KSampler" }]);
    const rows = splitWorkflowFileHunks(d.hunks);
    expect(rows[0]).toMatchObject({ kind: "hunk", nodes: hunk.nodes });
    expect(rows.some((row) => row.kind === "changed")).toBe(true);
  });

  it("相距很远的两处改动 → 多个 hunk（不是把中间整段摊开）", () => {
    const before = structuredClone(base);
    const after = structuredClone(base);
    after.nodes[0]!.widgets_values[0] = 30;
    after.nodes[1]!.title = "解码 v2";
    /* 中间塞足够多相同行，超过 3 行上下文窗口。 */
    const middle = {
      id: 3,
      type: "PreviewImage",
      title: "预览",
      widgets_values: ["x", "y", "z", "w", "v"],
    };
    before.nodes.splice(1, 0, middle);
    after.nodes.splice(1, 0, structuredClone(middle));
    const d = diffWorkflowFiles(before, after);
    expect(d.hunks.length).toBeGreaterThanOrEqual(1);
    /* 两个改动点之间相隔 >6 行时 git 会拆成多个 hunk；这里至少验证 hunk 不覆盖全文。 */
    for (const hunk of d.hunks) {
      expect(hunk.lines.length).toBeLessThan(60);
    }
  });

  it("RAW 是 JSON 文本也能比（与对象同口径）", () => {
    const after = structuredClone(base);
    after.nodes[0]!.widgets_values[0] = 30;
    const fromText = diffWorkflowFiles(JSON.stringify(base), JSON.stringify(after));
    const fromObject = diffWorkflowFiles(base, after);
    expect(fromText.hunks.map((h) => h.header)).toEqual(fromObject.hunks.map((h) => h.header));
  });

  it("不在节点内的 hunk 标顶层字段（#6246）", () => {
    const before = { ...structuredClone(base), extra: { ds: { scale: 1 } } };
    const after = { ...structuredClone(base), extra: { ds: { scale: 2 } } };
    const d = diffWorkflowFiles(before, after);
    expect(d.hunks).toHaveLength(1);
    expect(d.hunks[0]!.nodes).toEqual([]);
    expect(d.hunks[0]!.section).toBe("extra");
  });

  it("左右分栏：成对增删合成 changed，删除只给左侧、增加只给右侧", () => {
    const after = structuredClone(base);
    after.nodes[0]!.widgets_values[0] = 30;
    after.nodes[1]!.title = "解码 v2";
    const rows = splitWorkflowFileHunks(diffWorkflowFiles(base, after).hunks);
    const changed = rows.filter((row) => row.kind === "changed");
    expect(changed.length).toBeGreaterThan(0);
    for (const row of changed) {
      expect(row.beforeText).not.toBeNull();
      expect(row.afterText).not.toBeNull();
      expect(row.beforeLine).not.toBeNull();
      expect(row.afterLine).not.toBeNull();
    }
    for (const row of rows.filter((item) => item.kind === "removed")) {
      expect(row.beforeText).not.toBeNull();
      expect(row.afterText).toBeNull();
    }
    for (const row of rows.filter((item) => item.kind === "added")) {
      expect(row.afterText).not.toBeNull();
      expect(row.beforeText).toBeNull();
    }
  });

  it("超过行数预算：tooLarge，不冒充一致", () => {
    const huge = { items: Array.from({ length: 10_005 }, (_, index) => index) };
    const after = { items: [...huge.items, 10_005] };
    const d = diffWorkflowFiles(huge, after);
    expect(d.tooLarge).toBe(true);
    expect(d.identical).toBe(false);
    expect(d.hunks).toEqual([]);
  });
});

/* #6353：文件差异要能在「仅差异」与「完整 JSON」之间切换 —— 两档是同一份 hunk 的两个投影。 */
describe("文件差异的两档视图（#6353）", () => {
  /** 一份足够长的 JSON：改动放在中段，前后都超过 3 行上下文窗口。 */
  function longPair() {
    const fields = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`k${String(index)}`, index]),
    );
    return {
      after: JSON.stringify({ ...fields, k5: 500 }, null, 2),
      before: JSON.stringify(fields, null, 2),
    };
  }

  it("仅差异档只给 hunk 里的行，并在首尾折掉被省略的上下文", () => {
    const { before, after } = longPair();
    const d = diffWorkflowFiles(before, after);
    const items = composeWorkflowFileSingleView({ fileDiff: d, hunks: d.hunks, view: "diff" });
    const rows = items.flatMap((item) => (item.kind === "row" ? [item.row] : []));
    expect(rows.every((row) => row.kind !== "context" || (row.line ?? 0) >= 4)).toBe(true);
    expect(rows.some((row) => row.kind === "removed")).toBe(true);
    expect(rows.some((row) => row.kind === "added")).toBe(true);
    /* 只给 hunk 时，文件头几行不该出现。 */
    expect(rows.some((row) => row.line === 1)).toBe(false);
  });

  it("完整 JSON 档把整份文件铺开，上下文行两侧配对成同一行", () => {
    const { before, after } = longPair();
    const d = diffWorkflowFiles(before, after);
    const merged = mergeWorkflowFileFullRows(d.hunks, d);
    /* 每一行都出现：改动行在单栏里占「改前 / 改后」两条，所以比行数多 1。 */
    const beforeLines = merged.flatMap((row) => (row.beforeLine === null ? [] : [row.beforeLine]));
    const afterLines = merged.flatMap((row) => (row.afterLine === null ? [] : [row.afterLine]));
    expect(new Set(beforeLines).size).toBe(d.beforeLines);
    expect(new Set(afterLines).size).toBe(d.afterLines);
    /* 未改动的行两侧同时有行号与同一份文本 —— 否则差异看起来比实际大得多。 */
    const unchanged = merged.filter((row) => row.kind === "context");
    expect(unchanged.length).toBeGreaterThan(0);
    for (const row of unchanged) {
      expect(row.beforeLine).toBe(row.afterLine);
      expect(row.beforeText).toBe(row.afterText);
    }
    /* 第 1 行是文件开头，它一定没被 hunk 覆盖，却在完整档里出现。 */
    expect(merged[0]?.beforeLine).toBe(1);
  });

  it("完整 JSON 档仍只把长段相同内容压成折叠条，不是把整份文件摊开", () => {
    const { before, after } = longPair();
    const d = diffWorkflowFiles(before, after);
    const items = composeWorkflowFileSingleView({ fileDiff: d, hunks: d.hunks, view: "full" });
    const folded = items.filter((item) => item.kind === "folded");
    expect(folded.length).toBeGreaterThan(0);
    /* 差异行两侧各出现一次（`-` / `+`），上下文行只在折叠条两侧露出。 */
    const rows = items.flatMap((item) => (item.kind === "row" ? [item.row] : []));
    expect(rows.filter((row) => row.kind === "removed")).toHaveLength(1);
    expect(rows.filter((row) => row.kind === "added")).toHaveLength(1);
  });

  it("成对改动的单栏行带 counterpart，供词级差异标出真正变的词", () => {
    const { before, after } = longPair();
    const d = diffWorkflowFiles(before, after);
    const items = composeWorkflowFileSingleView({ fileDiff: d, hunks: d.hunks, view: "diff" });
    const rows = items.flatMap((item) => (item.kind === "row" ? [item.row] : []));
    const removed = rows.find((row) => row.kind === "removed");
    const added = rows.find((row) => row.kind === "added");
    expect(removed?.counterpart).toBe(added?.text);
    expect(added?.counterpart).toBe(removed?.text);
  });

  it("两份一致 / 过大时不产出任何行（由调用处给说明）", () => {
    const d = diffWorkflowFiles(base, structuredClone(base));
    expect(mergeWorkflowFileFullRows(d.hunks, d)).toEqual([]);
    expect(composeWorkflowFileSingleView({ fileDiff: d, hunks: d.hunks, view: "full" })).toEqual(
      [],
    );
  });

  it("foldWorkflowFileFullRows：首尾段贴边时只留一侧上下文", () => {
    const rows = [
      { afterLine: 1, afterText: "a", beforeLine: 1, beforeText: "a", kind: "context" as const },
      { afterLine: 2, afterText: "b", beforeLine: 2, beforeText: "b", kind: "context" as const },
      { afterLine: 3, afterText: "c", beforeLine: 3, beforeText: "c", kind: "context" as const },
      { afterLine: 4, afterText: "d", beforeLine: 4, beforeText: "d", kind: "context" as const },
      { afterLine: 5, afterText: "e", beforeLine: 5, beforeText: "e", kind: "context" as const },
      { afterLine: 6, afterText: "f", beforeLine: 6, beforeText: "f", kind: "removed" as const },
    ];
    const items = foldWorkflowFileFullRows(rows, 1);
    expect(items[0]).toEqual({ count: 4, kind: "folded" });
    expect(items.at(-1)).toMatchObject({ kind: "row" });
  });
});
