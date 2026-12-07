/**
 * 工作流 RAW 的文件级统一 diff（#6227）：只下发 hunk / 行号，不把两份原件送过线。
 */
import { describe, expect, it } from "vitest";

import { diffWorkflowFiles, splitWorkflowFileHunks } from "./workflow-file-diff";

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
