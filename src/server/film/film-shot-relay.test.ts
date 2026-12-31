// 成片生成时的尾帧接力：按 params 现场读来源镜片段、前序未完成时等待、失败回落并留读数。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createTask, synth, lipSyncTemplate, shouldUseLipSync, createLipSyncTask, relay, repo } =
  vi.hoisted(() => ({
    createTask: vi.fn<
      (input: { values?: Record<string, unknown> }) => Promise<{
        taskId: string;
        warnings?: Array<string>;
      }>
    >(() => Promise.resolve({ taskId: "video-task" })),
    synth: vi.fn(() =>
      Promise.resolve({
        imageUrl: "/api/generated/ff.png",
        inputImageName: "ff.png",
        taskId: "ff",
      }),
    ),
    lipSyncTemplate: vi.fn<() => unknown>(() => null),
    shouldUseLipSync: vi.fn(() => false),
    createLipSyncTask: vi.fn(() => Promise.resolve("lip-task")),
    relay: vi.fn<(clipUrl: string) => Promise<string | null>>(() =>
      Promise.resolve("/api/generated/tail.jpg"),
    ),
    repo: { listByFilm: vi.fn() },
  }));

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
vi.mock("~/lib/with-timeout", () => ({
  sleep: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock("~/lib/core/repository", () => ({ filmShotRepository: repo }));
vi.mock("./tail-frame", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  extractTailFrameUrl: relay,
}));

import { generateVideoShot } from "./film-shot";

const SOURCE = {
  id: "fs1",
  order: 0,
  shotId: "s1",
  status: "SUCCEEDED",
  videoPath: "/api/generated/prev.mp4",
};

const TARGET = {
  id: "fs2",
  order: 1,
  shotId: "s2",
  status: "IDLE",
  videoPath: null,
};

function firstFrameOf(callIndex = 0): unknown {
  const input = createTask.mock.calls[callIndex]?.[0];
  return input?.values?.["firstFrame"];
}

beforeEach(() => {
  vi.clearAllMocks();
  createTask.mockResolvedValue({ taskId: "video-task" });
  lipSyncTemplate.mockReturnValue(null);
  shouldUseLipSync.mockReturnValue(false);
  relay.mockResolvedValue("/api/generated/tail.jpg");
  repo.listByFilm.mockResolvedValue([SOURCE, TARGET]);
});

describe("generateVideoShot · 生成时解析尾帧接力", () => {
  it("按 continuityFromShotId 现场读来源镜片段尾帧，不依赖建片时的快照", async () => {
    const result = await generateVideoShot(
      "u1",
      {
        negative: null,
        params: {
          continuityFromShotId: "s1",
          firstFrame: "/api/generated/frame.png",
          videoWorkflowId: "wf-v",
        },
        prompt: "下一镜",
      },
      { filmId: "f1", filmShotId: "fs2", projectId: "p1", shotId: "s2" },
    );

    expect(repo.listByFilm).toHaveBeenCalledWith("f1");
    expect(relay).toHaveBeenCalledWith("/api/generated/prev.mp4");
    expect(firstFrameOf()).toBe("/api/generated/tail.jpg");
    expect(result.continuityNotice).toBeUndefined();
  });

  it("也接受显式 tailFrameShotId；来源镜仍在跑时等待出片段再抽尾帧", async () => {
    repo.listByFilm
      .mockResolvedValueOnce([{ ...SOURCE, status: "RUNNING", videoPath: null }, TARGET])
      .mockResolvedValue([SOURCE, TARGET]);

    const result = await generateVideoShot(
      "u1",
      {
        negative: null,
        params: {
          firstFrame: "/api/generated/frame.png",
          tailFrameShotId: "s1",
          videoWorkflowId: "wf-v",
        },
        prompt: "下一镜",
      },
      { filmId: "f1", filmShotId: "fs2", projectId: "p1", shotId: "s2" },
    );

    expect(repo.listByFilm).toHaveBeenCalledTimes(2);
    expect(relay).toHaveBeenCalledWith("/api/generated/prev.mp4");
    expect(firstFrameOf()).toBe("/api/generated/tail.jpg");
    expect(result.continuityNotice).toBeUndefined();
  });

  it("抽帧失败回落定稿首帧，并在结果里留下接力回落读数", async () => {
    relay.mockResolvedValueOnce(null);
    const result = await generateVideoShot(
      "u1",
      {
        negative: null,
        params: {
          continuityFromShotId: "s1",
          firstFrame: "/api/generated/frame.png",
          videoWorkflowId: "wf-v",
        },
        prompt: "下一镜",
      },
      { filmId: "f1", filmShotId: "fs2", projectId: "p1", shotId: "s2" },
    );

    expect(firstFrameOf()).toBe("/api/generated/frame.png");
    expect(result.continuityNotice).toContain("抽尾帧失败");
  });

  it("来源镜未产出片段时回落定稿首帧并留下读数", async () => {
    repo.listByFilm.mockResolvedValue([{ ...SOURCE, status: "FAILED", videoPath: null }, TARGET]);
    const result = await generateVideoShot(
      "u1",
      {
        negative: null,
        params: {
          continuityFromShotId: "s1",
          firstFrame: "/api/generated/frame.png",
          videoWorkflowId: "wf-v",
        },
        prompt: "下一镜",
      },
      { filmId: "f1", filmShotId: "fs2", projectId: "p1", shotId: "s2" },
    );

    expect(relay).not.toHaveBeenCalled();
    expect(firstFrameOf()).toBe("/api/generated/frame.png");
    expect(result.continuityNotice).toContain("未产出片段");
  });
});
