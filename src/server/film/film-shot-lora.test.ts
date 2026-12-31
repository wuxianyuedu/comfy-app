// 成片逐镜视频：角色 LoRA 经封装 values 下发，首帧合成与视频任务都带同一组。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createTask, synth, lipSyncTemplate, shouldUseLipSync, createLipSyncTask } = vi.hoisted(
  () => ({
    createTask: vi.fn<(input: unknown) => Promise<{ taskId: string; warnings?: Array<string> }>>(
      () => Promise.resolve({ taskId: "video-task" }),
    ),
    synth: vi.fn<
      (opts: Record<string, unknown>) => Promise<{
        imageUrl: string;
        inputImageName: string;
        taskId: string;
      }>
    >(() =>
      Promise.resolve({
        imageUrl: "/api/generated/ff.png",
        inputImageName: "ff.png",
        taskId: "ff",
      }),
    ),
    lipSyncTemplate: vi.fn<() => unknown>(() => null),
    shouldUseLipSync: vi.fn(() => false),
    createLipSyncTask: vi.fn<(input: Record<string, unknown>) => Promise<string>>(() =>
      Promise.resolve("lip-task"),
    ),
  }),
);

vi.mock("~/lib/workshop/workflow-run.server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory16(createTask),
);
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory33(synth),
);
vi.mock("~/server/workshop/comfyui", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory44(
    lipSyncTemplate,
    shouldUseLipSync,
  ),
);
vi.mock("./first-frame", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory32(),
);
vi.mock("./lip-sync-task", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory39(createLipSyncTask),
);
vi.mock("./tail-frame", () => ({ extractTailFrameUrl: vi.fn(() => Promise.resolve(null)) }));

import { isRecord } from "~/lib/is-record";
import { generateVideoShot } from "./film-shot";

const LORAS = [
  { name: "lora-a", strength: 0.9 },
  { name: "lora-b", strength: 0.6 },
];

beforeEach(() => {
  vi.clearAllMocks();
  createTask.mockResolvedValue({ taskId: "video-task" });
  synth.mockResolvedValue({
    imageUrl: "/api/generated/ff.png",
    inputImageName: "ff.png",
    taskId: "ff",
  });
  lipSyncTemplate.mockReturnValue(null);
  shouldUseLipSync.mockReturnValue(false);
});

describe("generateVideoShot · 角色 LoRA", () => {
  it("已有首帧：视频工作流 values 带全部角色 LoRA，封装 warnings 回传", async () => {
    createTask.mockResolvedValueOnce({
      taskId: "video-task",
      warnings: ["工作流只提供 1 个角色 LoRA 槽位，已按出场顺序应用前 1 个，忽略 1 个：lora-b"],
    });
    const res = await generateVideoShot(
      "u1",
      {
        loras: LORAS,
        negative: null,
        params: {
          firstFrame: "frame.png",
          frames: 49,
          fps: 16,
          videoWorkflowId: "wf-v",
        },
        prompt: "海边日落",
      },
      { projectId: "proj-cost-ledger" },
    );
    const input = createTask.mock.calls[0]?.[0];
    if (!isRecord(input) || !isRecord(input["values"])) {
      throw new TypeError("createWorkflowRunTask 入参缺 values");
    }
    expect(input["projectId"]).toBe("proj-cost-ledger");
    expect(input["values"]["loras"]).toEqual(LORAS);
    expect(res.warnings).toEqual([
      "工作流只提供 1 个角色 LoRA 槽位，已按出场顺序应用前 1 个，忽略 1 个：lora-b",
    ]);
  });

  it("需合成首帧：首帧合成与视频任务收到同一组 LoRA", async () => {
    const res = await generateVideoShot("u1", {
      loras: LORAS,
      negative: null,
      params: { imageWorkflowId: "wf-i", videoWorkflowId: "wf-v" },
      prompt: "海边日落",
    });
    expect(res.taskId).toBe("video-task");
    expect(synth).toHaveBeenCalledWith(expect.objectContaining({ loras: LORAS }));
    const input = createTask.mock.calls[0]?.[0];
    if (!isRecord(input) || !isRecord(input["values"])) {
      throw new TypeError("createWorkflowRunTask 入参缺 values");
    }
    expect(input["values"]["loras"]).toEqual(LORAS);
  });

  it("口型模板通道不下发 LoRA 时给出可见 warning（不静默）", async () => {
    lipSyncTemplate.mockReturnValue({ "1": { inputs: { audio: "{{audio}}" } } });
    shouldUseLipSync.mockReturnValue(true);
    createLipSyncTask.mockResolvedValueOnce("lip-task");
    const res = await generateVideoShot("u1", {
      loras: LORAS,
      negative: null,
      params: {
        audioPath: "/api/generated/voice.wav",
        firstFrame: "frame.png",
        videoWorkflowId: "wf-v",
      },
      prompt: "对白镜头",
    });
    expect(res.via).toBe("lipSync");
    expect(res.warnings?.join("")).toContain("角色 LoRA 未下发");
  });
});
