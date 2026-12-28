/**
 * `workflow-run.server`（工作流库工作流的服务端执行入口）的判决面测试。
 *
 * 这条路径是**成片工作室 / 首帧合成**唯一的本地执行入口（内置模板已移除），
 * 出错的表现是「任务建了但跑不出图」或「参数没落到端口上」——都属于用户只能
 * 看到一句「失败」的那类。这里锁三件事：
 *   ① 工作流不存在 / 不属于该用户 → 直接抛错（不许静默建一个空任务）；
 *   ② rawJson 有 / 无 → 建行与踢领取的两种结果（有载荷才提交、没载荷先报错）；
 *   ③ 对外封装的三元组真的按 nodeId + name 落到图上（数值回写不丢类型）。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

import { isRecord, isUnknownArray } from "~/lib/is-record";

const { kickMock, taskRepo } = vi.hoisted(() => ({
  kickMock: vi.fn<(job: unknown) => void>(() => undefined),
  taskRepo: {
    createQueued: vi.fn((_input: unknown) => ({ id: "task-1" })),
  },
}));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/lib/comfyui/executor-continuation", () => ({
  kickQueue: kickMock,
}));
vi.mock("./mode-contract.server", () => ({
  loadModeContracts: vi.fn(() =>
    Promise.resolve([
      {
        inputs: ["prompt", "negative", "size", "seed", "lora-name", "lora-strength"],
        mode: "T2I",
        required: ["prompt"],
      },
    ]),
  ),
}));

const wfRepoStub = vi.hoisted(() => ({
  findByIdForUser: vi.fn(),
}));

/* COMBO 候选来自 ComfyUI object_info，测试里用视图层同一份派生出口的桩代替。 */
const detailStub = vi.hoisted(() => ({
  buildWorkflowDetailFull: vi.fn(),
}));
vi.mock("~/lib/comfyui/workflow-detail", () => ({
  buildWorkflowDetailFull: detailStub.buildWorkflowDetailFull,
}));

/* `repository` 是 server-only 的 Drizzle 实现（import 即读库），本用例只想验
 * 编排判决，故两个仓储整体换桩（与 server/film/orchestrator.test.ts 同一口径）。 */
vi.mock("~/lib/core/repository", () => ({
  workflowTemplateRepository: wfRepoStub,
  taskRepository: taskRepo,
}));

import { createWorkflowRunTask, prepareWorkflowRun } from "./workflow-run.server";

beforeEach(() => {
  vi.clearAllMocks();
  detailStub.buildWorkflowDetailFull.mockResolvedValue({ workflowIO: {} });
});

const IO = {
  "1::widget::prompt": {
    direction: "input",
    kind: "widget",
    nodeId: "1",
    name: "prompt",
    type: "STRING",
    defaultValue: "",
  },
  "2::widget::steps": {
    direction: "input",
    kind: "widget",
    nodeId: "2",
    name: "steps",
    type: "INT",
    defaultValue: 20,
  },
};

describe("createWorkflowRunTask", () => {
  it("工作流不存在 → 抛错且不建任务", async () => {
    wfRepoStub.findByIdForUser.mockResolvedValue(null);
    await expect(
      createWorkflowRunTask({
        userId: "u1",
        workflowId: "nope",
        values: { prompt: "hi" },
      }),
    ).rejects.toThrow("工作流不存在");
    expect(taskRepo.createQueued).not.toHaveBeenCalled();
    expect(kickMock).not.toHaveBeenCalled();
  });

  it("rawJson 工作流 → 建行带 execPayload + workflowInputs，随后踢一次领取", async () => {
    wfRepoStub.findByIdForUser.mockResolvedValue({
      id: "wf-1",
      name: "库生图",
      taskType: "T2I",
      modes: "[]",
      defaultMode: null,
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
      workflowIO: IO,
      /* 落点只认作者连的线：提示词口连到该端口。 */
      paramMap: { source: { "mode:T2I": { prompt: "1::widget::prompt" } } },
    });
    const res = await createWorkflowRunTask({
      userId: "u1",
      workflowId: "wf-1",
      values: { prompt: "一只猫" },
    });
    expect(res).toEqual({
      taskId: "task-1",
      workflowName: "库生图",
      taskType: "T2I",
    });
    const createdRaw = taskRepo.createQueued.mock.calls[0]?.[0];
    if (!isRecord(createdRaw)) {
      throw new TypeError("createQueued 首次调用必须带入参对象");
    }
    const createdParams = createdRaw.params;
    if (!isRecord(createdParams)) {
      throw new TypeError("createQueued 入参缺 params 对象");
    }
    expect(createdRaw.prompt).toBe("一只猫");
    expect(createdRaw.workflowName).toBe("库生图");
    /* 按工作流独立超时（#5378）：工坊/成片入口与 tRPC 生成同一份口径。 */
    expect(createdParams.timeoutMs).toBe(600_000);
    expect(createdParams.workflowInputs).toContainEqual({
      nodeId: "1",
      name: "prompt",
      value: "一只猫",
    });
    // 载荷只随行走（§14 D1 第二刀：派发是库里的一次 pull，不再有内存 Job）
    expect(createdRaw.execPayload).toBeDefined();
    expect(createdRaw.claimedBy).toBe("inline");
    expect(kickMock).toHaveBeenCalledTimes(1);
  });

  it("工作流没有负向口但传入负向词 → 丢掉负面词并在 warnings 说明「负向词未生效」，不回写正向词", async () => {
    wfRepoStub.findByIdForUser.mockResolvedValue({
      id: "wf-no-neg",
      name: "库生图",
      taskType: "T2I",
      modes: "[]",
      defaultMode: null,
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
      workflowIO: IO,
      paramMap: { source: { "mode:T2I": { prompt: "1::widget::prompt" } } },
    });
    const res = await createWorkflowRunTask({
      userId: "u1",
      workflowId: "wf-no-neg",
      values: { prompt: "一只猫", negativePrompt: "模糊, 低质量" },
    });
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings?.[0]).toContain("负向词未生效");
    expect(res.warnings?.[0]).toContain("2 项");
    const createdRaw = taskRepo.createQueued.mock.calls[0]?.[0];
    if (!isRecord(createdRaw)) {
      throw new TypeError("createQueued 首次调用必须带入参对象");
    }
    const createdParams = createdRaw.params;
    if (!isRecord(createdParams)) {
      throw new TypeError("createQueued 入参缺 params 对象");
    }
    expect(createdParams.warnings).toEqual(res.warnings);
    /* 正向词保持原样：负面词不被改写成「无X」折进正向。 */
    const inputs: unknown = createdParams.workflowInputs;
    expect(isUnknownArray(inputs)).toBe(true);
    const promptInput = isUnknownArray(inputs)
      ? inputs.find((item) => isRecord(item) && item.name === "prompt")
      : undefined;
    expect(isRecord(promptInput) ? promptInput.value : undefined).toBe("一只猫");
  });

  it("角色 LoRA 只有一个槽 → 按序应用第一个，截断余项写 warnings 并随任务落账", async () => {
    const loraIO = {
      "10::widget::lora_name": {
        direction: "input",
        kind: "widget",
        nodeId: "10",
        name: "lora_name",
        type: "STRING",
        defaultValue: "",
      },
      "10::widget::strength_model": {
        direction: "input",
        kind: "widget",
        nodeId: "10",
        name: "strength_model",
        type: "FLOAT",
        defaultValue: 1,
      },
    };
    wfRepoStub.findByIdForUser.mockResolvedValue({
      id: "wf-lora",
      name: "库生图",
      taskType: "T2I",
      modes: "[]",
      defaultMode: null,
      rawJson: { nodes: [{ id: "10", type: "LoraLoader" }] },
      workflowIO: loraIO,
      paramMap: {
        source: {
          "mode:T2I": {
            "lora-name": "10::widget::lora_name",
            "lora-strength": "10::widget::strength_model",
          },
        },
      },
    });
    const res = await createWorkflowRunTask({
      userId: "u1",
      workflowId: "wf-lora",
      values: {
        loras: [
          { name: "lora-a", strength: 0.8 },
          { name: "lora-b", strength: 0.4 },
        ],
      },
    });
    expect(res.warnings?.join("")).toContain("只提供 1 个角色 LoRA 槽位");
    expect(res.warnings?.join("")).toContain("lora-b");
    const createdRaw = taskRepo.createQueued.mock.calls[0]?.[0];
    if (!isRecord(createdRaw) || !isRecord(createdRaw.params)) {
      throw new TypeError("createQueued 入参缺 params 对象");
    }
    expect(createdRaw.params.workflowInputs).toContainEqual({
      nodeId: "10",
      name: "lora_name",
      value: "lora-a",
    });
    expect(createdRaw.params.warnings).toEqual(res.warnings);
  });

  it("COMBO 尺寸口用富化后的候选全称，不落裸比例（ISSUE #5137）", async () => {
    detailStub.buildWorkflowDetailFull.mockResolvedValue({
      workflowIO: {
        "2::widget::aspect_ratio": { options: ["1:1 (Square)", "16:9 (Widescreen)"] },
      },
    });
    wfRepoStub.findByIdForUser.mockResolvedValue({
      id: "wf-combo",
      name: "库生图",
      taskType: "T2I",
      modes: "[]",
      defaultMode: null,
      rawJson: { nodes: [{ id: "2", type: "ResolutionSelector" }] },
      workflowIO: {
        "2::widget::aspect_ratio": {
          direction: "input",
          kind: "widget",
          nodeId: "2",
          name: "aspect_ratio",
          type: "COMBO",
        },
      },
      paramMap: { source: { "mode:T2I": { size: "2::widget::aspect_ratio" } } },
    });
    const ctx = await prepareWorkflowRun("u1", "wf-combo");
    /* 身份字段仍以库行为准，只把 object_info 的候选拷回来。 */
    expect(ctx?.io["2::widget::aspect_ratio"]).toMatchObject({
      nodeId: "2",
      name: "aspect_ratio",
      direction: "input",
      options: ["1:1 (Square)", "16:9 (Widescreen)"],
    });
    expect(detailStub.buildWorkflowDetailFull).toHaveBeenCalledWith("u1", "wf-combo");
  });

  it("富化失败时按库里 IO 回落，不阻断入队（ISSUE #5137）", async () => {
    detailStub.buildWorkflowDetailFull.mockRejectedValue(new Error("comfy offline"));
    wfRepoStub.findByIdForUser.mockResolvedValue({
      id: "wf-offline",
      name: "库生图",
      taskType: "T2I",
      modes: "[]",
      defaultMode: null,
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
      workflowIO: IO,
      paramMap: { source: { "mode:T2I": { prompt: "1::widget::prompt" } } },
    });
    await expect(
      createWorkflowRunTask({ userId: "u1", workflowId: "wf-offline", values: { prompt: "猫" } }),
    ).resolves.toMatchObject({ taskId: "task-1" });
    expect(taskRepo.createQueued).toHaveBeenCalledTimes(1);
  });

  it("无 rawJson → 抛「没有可执行内容」，不建任务也不踢领取", async () => {
    wfRepoStub.findByIdForUser.mockResolvedValue({
      id: "wf-2",
      name: "空工作流",
      taskType: "T2I",
      modes: "[]",
      defaultMode: null,
      rawJson: null,
      workflowIO: IO,
      paramMap: { source: { "mode:T2I": { prompt: "1::widget::prompt" } } },
    });
    await expect(
      createWorkflowRunTask({
        userId: "u1",
        workflowId: "wf-2",
        values: { prompt: "新提示词" },
      }),
    ).rejects.toThrow("工作流没有可执行内容");
    expect(kickMock).not.toHaveBeenCalled();
  });
});
