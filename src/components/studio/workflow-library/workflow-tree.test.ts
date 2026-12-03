import { describe, expect, it } from "vitest";

import type { WorkflowRow } from "./workflow-library-config";
import { buildWorkflowTree, leafCount, WORKFLOW_TREE_LAYOUTS } from "./workflow-tree";

function row(over: Partial<WorkflowRow> & { id: string; name: string }): WorkflowRow {
  return {
    taskType: "T2I",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...over,
  };
}

const rows: Array<WorkflowRow> = [
  row({ id: "d1", name: "disk-img", source: "disk", taskType: "T2I", modelTags: ["z-image"] }),
  row({ id: "d2", name: "disk-vid", source: "disk", taskType: "I2V", modelTags: [] }),
  row({
    id: "o1",
    name: "official-img",
    source: "official",
    taskType: "T2I",
    modelTags: ["z-image", "wan"],
  }),
  row({ id: "c1", name: "cloud-img", source: "cloud", taskType: "T2I", modelTags: [] }),
];

function leafIds(nodes: ReturnType<typeof buildWorkflowTree>): Array<string> {
  return nodes.flatMap((node) => (node.workflow ? [node.workflow.id] : leafIds(node.children)));
}

describe("工作流树布局登记（#5394）", () => {
  it("三种布局：按来源 / 按用途 / 按模型", () => {
    expect(WORKFLOW_TREE_LAYOUTS.map((layout) => layout.id)).toEqual(["source", "kind", "model"]);
  });
});

describe("按来源布局", () => {
  it("顶层 = 磁盘 / 官方 / 云端，三类恒定渲染（#5869）", () => {
    const tree = buildWorkflowTree("source", rows);
    expect(tree.map((node) => node.label)).toEqual(["磁盘", "官方", "云端"]);
    expect(leafIds(tree)).toEqual(["d1", "d2", "o1", "c1"]);
  });

  it("某一类没有工作流时仍渲染该类，children 为空（视图据此显示空态）", () => {
    const tree = buildWorkflowTree("source", [rows[0]!]);
    expect(tree.map((node) => node.label)).toEqual(["磁盘", "官方", "云端"]);
    expect(tree.map((node) => node.children.length)).toEqual([1, 0, 0]);
    expect(leafIds(tree)).toEqual(["d1"]);
  });

  it("来源组内按用途再分组，叶子 key 全局唯一", () => {
    const tree = buildWorkflowTree("source", rows);
    const keys = tree.flatMap((node) => leafIds(node.children));
    expect(keys.length).toBe(4);
    expect(new Set(tree.flatMap((node) => node.children.map((child) => child.key))).size).toBe(4);
  });
});

describe("按用途布局", () => {
  it("按模式码的中文标签分组，全部工作流各出现一次", () => {
    const tree = buildWorkflowTree("kind", rows);
    expect(leafIds(tree).sort()).toEqual(["c1", "d1", "d2", "o1"]);
    expect(leafCount({ children: tree, key: "root", label: "root" })).toBe(4);
  });
});

describe("按模型布局", () => {
  it("每个模型标签一组，多标签工作流在各组都出现；无标签归「未标记模型」", () => {
    const tree = buildWorkflowTree("model", rows);
    const byTag = new Map(tree.map((node) => [node.label, leafIds([node])]));
    expect(byTag.get("z-image")?.sort()).toEqual(["d1", "o1"]);
    expect(byTag.get("wan")).toEqual(["o1"]);
    expect(byTag.get("未标记模型")?.sort()).toEqual(["c1", "d2"]);
  });
});
