// 成片逐镜视频：表演参考整段视频走 referenceVideos，不混进图片槽；提示词带职责标注。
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

const VIDEO = "/api/generated/acting.mp4";

beforeEach(() => {
  vi.clearAllMocks();
  createTask.mockResolvedValue({ taskId: "video-task" });
  lipSyncTemplate.mockReturnValue(null);
  shouldUseLipSync.mockReturnValue(false);
});

describe("generateVideoShot · 表演参考视频", () => {
  it("视频任务拿到整段表演参考（referenceVideos），且不塞进 referenceImages", async () => {
    await generateVideoShot("u1", {
      negative: null,
      params: { firstFrame: "frame.png", videoWorkflowId: "wf-v" },
      performanceVideos: [VIDEO],
      prompt: "海边日落",
    });
    const input = createTask.mock.calls[0]?.[0];
    if (!isRecord(input) || !isRecord(input["values"])) {
      throw new TypeError("createWorkflowRunTask 入参缺 values");
    }
    expect(input["values"]["referenceVideos"]).toEqual([VIDEO]);
    expect(input["values"]["referenceImages"]).toBeUndefined();
    expect(String(input["values"]["prompt"])).not.toContain("@video_1=performance");
    expect(String(input["values"]["prompt"])).not.toContain("这是表演参考，只取神态与动作");
    expect(String(input["values"]["prompt"])).not.toContain("不采用背景、机位与服装变化");
  });

  it("口型通道不下发表演参考视频时给可见 warning（不静默）", async () => {
    lipSyncTemplate.mockReturnValue({ "1": { inputs: { audio: "{{audio}}" } } });
    shouldUseLipSync.mockReturnValue(true);
    createLipSyncTask.mockResolvedValueOnce("lip-task");
    const res = await generateVideoShot("u1", {
      negative: null,
      params: {
        audioPath: "/api/generated/voice.wav",
        firstFrame: "frame.png",
        videoWorkflowId: "wf-v",
      },
      performanceVideos: [VIDEO],
      prompt: "对白镜头",
    });
    expect(res.via).toBe("lipSync");
    expect(res.warnings?.join("")).toContain("表演参考视频未下发");
  });
});
