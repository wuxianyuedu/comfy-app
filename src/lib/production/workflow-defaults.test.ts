import { describe, expect, it } from "vitest";

import {
  EMPTY_WORKFLOW_DEFAULTS,
  mergeWorkflowDefaults,
  normalizeProjectWorkflowDefaults,
  resolveRunWorkflowSelection,
  runStartWorkflowError,
} from "./workflow-defaults";

describe("normalizeProjectWorkflowDefaults", () => {
  it("脏形状回落空串并 trim", () => {
    expect(normalizeProjectWorkflowDefaults(null)).toEqual(EMPTY_WORKFLOW_DEFAULTS);
    expect(
      normalizeProjectWorkflowDefaults({
        imageWorkflowId: "  wf-i ",
        videoWorkflowId: 42,
        lipSyncWorkflowId: "wf-lip",
      }),
    ).toEqual({
      imageWorkflowId: "wf-i",
      videoWorkflowId: "",
      lipSyncWorkflowId: "wf-lip",
      ttsWorkflowId: "",
    });
  });
});

describe("mergeWorkflowDefaults", () => {
  it("只覆盖显式字段，空串可清空", () => {
    const base = { ...EMPTY_WORKFLOW_DEFAULTS, imageWorkflowId: "wf-i", ttsWorkflowId: "wf-t" };
    expect(
      mergeWorkflowDefaults(base, { imageWorkflowId: "  ", videoWorkflowId: " wf-v " }),
    ).toEqual({
      imageWorkflowId: "",
      lipSyncWorkflowId: "",
      ttsWorkflowId: "wf-t",
      videoWorkflowId: "wf-v",
    });
  });
});

describe("resolveRunWorkflowSelection", () => {
  it("优先级：显式入参 → run 现值 → 项目默认", () => {
    const defaults = { ...EMPTY_WORKFLOW_DEFAULTS, imageWorkflowId: "p-i", videoWorkflowId: "p-v" };
    const res = resolveRunWorkflowSelection({
      current: { imageWorkflowId: "r-i", videoWorkflowId: "" },
      defaults,
      input: { videoWorkflowId: "in-v" },
    });
    expect(res.imageWorkflowId).toBe("r-i");
    expect(res.videoWorkflowId).toBe("in-v");
    expect(res.source).toEqual({ image: "run", video: "input" });
  });

  it("都为空时标 missing", () => {
    const res = resolveRunWorkflowSelection({
      current: { imageWorkflowId: "", videoWorkflowId: "" },
      defaults: EMPTY_WORKFLOW_DEFAULTS,
      input: {},
    });
    expect(res.source).toEqual({ image: "missing", video: "missing" });
  });
});

describe("runStartWorkflowError", () => {
  it("缺失两类时列全，并给项目设置 / CLI / MCP 出口", () => {
    const message = runStartWorkflowError({
      availability: { image: "missing", video: "missing" },
      imageWorkflowId: "",
      videoWorkflowId: "",
    });
    expect(message).toContain("缺少图类工作流");
    expect(message).toContain("缺少视频类工作流");
    expect(message).toContain("项目设置");
    expect(message).toContain("--image-workflow");
    expect(message).toContain("imageWorkflowId");
  });

  it("失效 id 点名并说明已停用 / 不存在", () => {
    const message = runStartWorkflowError({
      availability: { image: "unavailable", video: "ok" },
      imageWorkflowId: "wf-gone",
      videoWorkflowId: "wf-v",
    });
    expect(message).toContain("wf-gone");
    expect(message).toContain("不存在、已停用或无权使用");
    expect(message).not.toContain("缺少视频类工作流");
  });

  it("全部可用返回 null", () => {
    expect(
      runStartWorkflowError({
        availability: { image: "ok", video: "ok" },
        imageWorkflowId: "wf-i",
        videoWorkflowId: "wf-v",
      }),
    ).toBeNull();
  });
});
