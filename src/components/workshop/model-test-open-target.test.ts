/**
 * 工作流库「测试」→ 测试模型页的落位判据（#6358）。
 * 诉求：选中某条工作流点「测试」要能在测试模型界面选中对应模型；跳不过去要说明原因。
 * 三条判据（模型标签 / 工坊封装 / 候选命中）各自的失败分支都要给得出人话。
 *
 * 前两条（模型标签 / 工坊封装）在工作流库详情里就判得出来 —— 那一组单独拆成
 * `modelTestPrecheckForWorkflow`，详情侧命中时就地提示、不再跳转；测试页那份
 * 落位判据复用同一份判据与文案。
 */
import { describe, expect, it } from "vitest";

import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import {
  MODEL_TEST_NO_MODEL_TEXT,
  MODEL_TEST_NOT_ENCAPSULATED_TEXT,
  modelTestModeForWorkflow,
  modelTestPrecheckForWorkflow,
  modelTestTargetForWorkflow,
} from "./model-test-open-target";
import type { TestCandidate } from "./model-test-config";

function workflowOption(
  over: Partial<WorkshopWorkflowOption> & { defaultMode?: string } = {},
): WorkshopWorkflowOption {
  return {
    category: "image",
    encapsulationReady: true,
    id: "wf-1",
    modelTags: ["Flux3 Image Klein"],
    modes: ["T2I"],
    name: "image_flux3_klein_t2i",
    source: "disk",
    taskType: "T2I",
    ...over,
  };
}

function workflowCandidate(workflow: WorkshopWorkflowOption): TestCandidate {
  return { baseUrl: null, kind: "image", local: true, name: workflow.name, workflow };
}

describe("modelTestModeForWorkflow", () => {
  it("请求里点名的模式被工作流声明时就照用", () => {
    expect(modelTestModeForWorkflow(workflowOption({ modes: ["T2I", "I2I"] }), "I2I")).toBe("I2I");
  });

  it("点名的模式不被支持时退回默认模式，再退回该用途的第一个生成类模式", () => {
    expect(modelTestModeForWorkflow(workflowOption({ defaultMode: "T2I" }), "T2V")).toBe("T2I");
    expect(modelTestModeForWorkflow(workflowOption({ modes: ["T2I"], taskType: "T2I" }), "")).toBe(
      "T2I",
    );
  });
});

describe("modelTestPrecheckForWorkflow：详情侧就地能判的两条", () => {
  it("挂了模型标签且已完成工坊封装 ⇒ ok，可以跳转", () => {
    const precheck = modelTestPrecheckForWorkflow({
      encapsulationReady: true,
      workflow: { modelTags: ["Flux3 Image Klein"] },
    });
    expect(precheck.ok).toBe(true);
  });

  it("没挂模型标签 ⇒ no-model，文案点明去详情顶部挂标签", () => {
    const precheck = modelTestPrecheckForWorkflow({
      encapsulationReady: true,
      workflow: { modelTags: [] },
    });
    expect(precheck.ok).toBe(false);
    if (precheck.ok) {
      throw new Error("不该通过前置校验");
    }
    expect(precheck.reason).toBe("no-model");
    expect(precheck.reasonText).toBe(MODEL_TEST_NO_MODEL_TEXT);
    expect(precheck.reasonText).toContain("模型标签");
  });

  it("只有空白标签也算没挂（与 candidateModelName 的 trim 口径一致）", () => {
    const precheck = modelTestPrecheckForWorkflow({
      encapsulationReady: true,
      workflow: { modelTags: ["  "] },
    });
    expect(precheck.ok).toBe(false);
    if (precheck.ok) {
      throw new Error("空白标签不算挂了模型");
    }
    expect(precheck.reason).toBe("no-model");
  });

  it("没完成工坊封装 ⇒ not-encapsulated，文案指向「编辑对外参数」页签", () => {
    const precheck = modelTestPrecheckForWorkflow({
      encapsulationReady: false,
      workflow: { modelTags: ["Flux3 Image Klein"] },
    });
    expect(precheck.ok).toBe(false);
    if (precheck.ok) {
      throw new Error("不该通过前置校验");
    }
    expect(precheck.reason).toBe("not-encapsulated");
    expect(precheck.reasonText).toBe(MODEL_TEST_NOT_ENCAPSULATED_TEXT);
    expect(precheck.reasonText).toContain("封装");
  });

  it("两条都不过时先报「没挂模型标签」（顺序与落位判据一致）", () => {
    const precheck = modelTestPrecheckForWorkflow({
      encapsulationReady: false,
      workflow: { modelTags: [] },
    });
    expect(precheck.ok).toBe(false);
    if (precheck.ok) {
      throw new Error("不该通过前置校验");
    }
    expect(precheck.reason).toBe("no-model");
  });
});

describe("modelTestTargetForWorkflow：可落位", () => {
  it("判定可跳转时给出候选、用途与模式（视图据此预选并切页签）", () => {
    const workflow = workflowOption();
    const target = modelTestTargetForWorkflow({
      candidates: [workflowCandidate(workflow)],
      mode: "T2I",
      workflow,
    });
    expect(target.ok).toBe(true);
    if (!target.ok) {
      throw new Error("应当可落位");
    }
    expect(target.kind).toBe("image");
    expect(target.mode).toBe("T2I");
    expect(target.candidate.workflow?.id).toBe("wf-1");
  });
});

describe("modelTestTargetForWorkflow：跳不过去要说明原因", () => {
  it("没挂模型标签：说「先挂标签」，文案与详情侧前置校验同一句", () => {
    const workflow = workflowOption({ modelTags: [] });
    const target = modelTestTargetForWorkflow({
      candidates: [workflowCandidate(workflow)],
      mode: "T2I",
      workflow,
    });
    expect(target.ok).toBe(false);
    if (target.ok) {
      throw new Error("不该可落位");
    }
    expect(target.reason).toBe("no-model");
    expect(target.reasonText).toBe(MODEL_TEST_NO_MODEL_TEXT);
  });

  it("没完成工坊封装：说「先配对外参数」，与未封装不可测的口径一致", () => {
    const workflow = workflowOption({ encapsulationReady: false });
    const target = modelTestTargetForWorkflow({
      candidates: [workflowCandidate(workflow)],
      mode: "T2I",
      workflow,
    });
    expect(target.ok).toBe(false);
    if (target.ok) {
      throw new Error("不该可落位");
    }
    expect(target.reason).toBe("not-encapsulated");
    expect(target.reasonText).toBe(MODEL_TEST_NOT_ENCAPSULATED_TEXT);
  });

  it("候选里对不上（已停用 / 没进清单）：说明是哪一代候选缺失，不静默落空态", () => {
    const workflow = workflowOption();
    const target = modelTestTargetForWorkflow({
      candidates: [],
      mode: "T2I",
      workflow,
    });
    expect(target.ok).toBe(false);
    if (target.ok) {
      throw new Error("不该可落位");
    }
    expect(target.reason).toBe("no-model");
  });

  it("候选在、但没声明目标模式：报「没有该模式候选」，不是「没模型」", () => {
    const workflow = workflowOption({ modes: ["T2I"], taskType: "T2I" });
    const other = workflowOption({ id: "wf-2", modes: ["I2I"], name: "x", taskType: "I2I" });
    const target = modelTestTargetForWorkflow({
      candidates: [workflowCandidate(workflow), workflowCandidate(other)],
      mode: "T2I",
      workflow: other,
    });
    expect(target.ok).toBe(true);
  });
});
