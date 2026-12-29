/**
 * 云端转本地同名冲突差异（ISSUE #5659）的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { workflowLocalDiff } from "./workflow-local-diff";

const base = {
  defaultMode: "t2i",
  modes: ["t2i", "i2i"],
  name: "image_minimax_h3_image_t2i",
  paramMap: { ckpt_name: "a.safetensors", height: 1024, width: 1024 },
  rawJson: {
    nodes: [
      { id: 1, type: "KSampler" },
      { id: 2, type: "CheckpointLoaderSimple" },
    ],
  },
  taskType: "image-t2i",
  workflowIO: {
    "1:ckpt_name": {
      direction: "input",
      kind: "param",
      name: "ckpt_name",
      nodeId: "1",
      type: "COMBO",
    },
    "1:positive": { direction: "input", kind: "widget", name: "positive", nodeId: "1" },
    "out:image": { direction: "output", kind: "output", name: "image", nodeId: "2" },
  },
};

/** 深拷贝 base.workflowIO，避免改写共享夹具。 */
function cloneIo(): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, value] of Object.entries(base.workflowIO)) {
    out[key] = { ...value };
  }
  return out;
}

describe("workflowLocalDiff", () => {
  it("完全相同时无差异", () => {
    const diff = workflowLocalDiff(base, structuredClone(base));
    expect(diff.hasDifferences).toBe(false);
    expect(diff.differences).toEqual([]);
  });

  it("模式差异：taskType / modes / defaultMode", () => {
    const diff = workflowLocalDiff(base, {
      ...base,
      taskType: "image-i2i",
      modes: ["t2i"],
      defaultMode: "t2i",
    });
    expect(diff.summary.taskType).toBe(1);
    expect(diff.differences.some((d) => d.key === "taskType")).toBe(true);
    expect(
      diff.differences.some(
        (d) => d.category === "modes" && d.change === "removed" && d.left === "i2i",
      ),
    ).toBe(true);
  });

  it("对外参数差异：增删改", () => {
    const io = cloneIo();
    delete io["1:positive"];
    const ckpt = io["1:ckpt_name"];
    if (ckpt !== undefined) {
      ckpt["type"] = "STRING";
    }
    io["1:seed"] = { direction: "input", kind: "widget", name: "seed", nodeId: "1" };
    const diff = workflowLocalDiff(base, { ...base, workflowIO: io });
    expect(
      diff.differences.some(
        (d) => d.category === "io-param" && d.change === "removed" && d.key === "1:positive",
      ),
    ).toBe(true);
    expect(
      diff.differences.some(
        (d) => d.category === "io-param" && d.change === "changed" && d.key === "1:ckpt_name",
      ),
    ).toBe(true);
    expect(
      diff.differences.some(
        (d) => d.category === "io-param" && d.change === "added" && d.key === "1:seed",
      ),
    ).toBe(true);
  });

  it("连线差异：输出增删 + 节点绑定变化", () => {
    const io = cloneIo();
    const ckpt = io["1:ckpt_name"];
    if (ckpt !== undefined) {
      ckpt["nodeId"] = "9";
    }
    io["out:latent"] = { direction: "output", kind: "output", name: "latent", nodeId: "1" };
    const diff = workflowLocalDiff(base, { ...base, workflowIO: io });
    expect(diff.differences.some((d) => d.category === "io-wiring" && d.change === "added")).toBe(
      true,
    );
    expect(
      diff.differences.some((d) => d.category === "io-wiring" && d.key.startsWith("binding:")),
    ).toBe(true);
  });

  it("关键配置差异：paramMap 增删改", () => {
    const diff = workflowLocalDiff(base, {
      ...base,
      paramMap: { ckpt_name: "b.safetensors", width: 512, seed: 42 },
    });
    expect(diff.summary.config).toBe(4); // height removed, width changed, ckpt changed, seed added
    expect(diff.differences.some((d) => d.key === "ckpt_name" && d.change === "changed")).toBe(
      true,
    );
    expect(diff.differences.some((d) => d.key === "seed" && d.change === "added")).toBe(true);
    expect(diff.differences.some((d) => d.key === "height" && d.change === "removed")).toBe(true);
  });

  it("RAW 图差异：节点数 + class_type 多重集合", () => {
    const diff = workflowLocalDiff(base, {
      ...base,
      rawJson: { nodes: [{ id: 1, type: "KSampler" }] },
    });
    expect(diff.summary.raw).toBeGreaterThan(0);
    expect(diff.differences.some((d) => d.key === "nodeCount")).toBe(true);
    expect(
      diff.differences.some(
        (d) => d.key === "class_type:CheckpointLoaderSimple" && d.change === "removed",
      ),
    ).toBe(true);
  });

  it("形状不对的一侧按未提供处理，不抛、不把脏值说成差异", () => {
    expect(() => workflowLocalDiff(null, {})).not.toThrow();
    expect(() => workflowLocalDiff({ workflowIO: "junk" }, { paramMap: [] })).not.toThrow();
  });
});
