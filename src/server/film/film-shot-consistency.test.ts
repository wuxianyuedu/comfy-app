// 成片首帧一致性：角色参考图按职责进首帧 prompt/图槽，同角色同场景种子稳定、逐镜可覆盖；视频步骤也带参考图。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createTask, synth, lipSyncTemplate, shouldUseLipSync, createLipSyncTask, relay } =
  vi.hoisted(() => ({
    createTask: vi.fn<(input: unknown) => Promise<{ taskId: string; warnings?: Array<string> }>>(
      () => Promise.resolve({ taskId: "video-task" }),
    ),
    synth: vi.fn<
      (input: Record<string, unknown>) => Promise<{
        imageUrl: string;
        inputImageName: string;
        taskId: string;
        warnings?: Array<string>;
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
    createLipSyncTask: vi.fn(() => Promise.resolve("lip-task")),
    relay: vi.fn(() => Promise.resolve(null)),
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
vi.mock("./tail-frame", () => ({
  extractTailFrameUrl: relay,
  resolveFilmTailFrameSource: vi.fn(() => Promise.resolve({})),
}));

import { isRecord } from "~/lib/is-record";
import { generateVideoShot } from "./film-shot";

const CHARACTERS = [
  {
    id: "c1",
    name: "小满",
    performanceFrameUrl: "/perf-frame.jpg",
    portraitUrl: "/portrait.png",
    threeViewUrl: "/three-view.png",
  },
];

function callValues(callIndex = 0): Record<string, unknown> {
  const input = createTask.mock.calls[callIndex]?.[0];
  if (!isRecord(input) || !isRecord(input["values"])) {
    throw new TypeError("createWorkflowRunTask 入参缺 values");
  }
  return input["values"];
}

function synthArg(callIndex = 0): Record<string, unknown> {
  const arg = synth.mock.calls[callIndex]?.[0];
  if (!isRecord(arg)) {
    throw new TypeError("synthesizeFirstFrame 入参不是对象");
  }
  return arg;
}

function shotParams(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    characterIds: ["c1"],
    imageWorkflowId: "wf-img",
    sceneId: "scene-1",
    videoWorkflowId: "wf-v",
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  createTask.mockResolvedValue({ taskId: "video-task" });
  lipSyncTemplate.mockReturnValue(null);
  shouldUseLipSync.mockReturnValue(false);
  synth.mockResolvedValue({
    imageUrl: "/api/generated/ff.png",
    inputImageName: "ff.png",
    taskId: "ff",
  });
  relay.mockResolvedValue(null);
});

describe("generateVideoShot · 首帧角色参考与稳定种子", () => {
  it("首帧合成带出场角色生效定妆照与职责注解；视频工作流也拿参考图与表演参考", async () => {
    await generateVideoShot(
      "u1",
      {
        negative: null,
        params: shotParams(),
        performanceVideos: ["/acting.mp4"],
        prompt: "小满站在天台",
      },
      { characters: CHARACTERS, filmId: "f1", filmShotId: "fs1", projectId: "p1", shotId: "s1" },
    );

    const firstFrame = synthArg();
    expect(firstFrame["referenceImages"]).toContain("/portrait.png");
    // 身份参考（定妆照/三视图）优先，表演参考在后
    expect(firstFrame["referenceImages"]).toEqual([
      "/three-view.png",
      "/portrait.png",
      "/perf-frame.jpg",
    ]);
    expect(typeof firstFrame["seed"]).toBe("number");
    expect(Number.isSafeInteger(firstFrame["seed"])).toBe(true);

    const video = callValues();
    expect(video["referenceImages"]).toContain("/portrait.png");
    expect(video["referenceVideos"]).toEqual(["/acting.mp4"]);
    expect(video["seed"]).toBe(firstFrame["seed"]);
  });

  it("同一角色同一场景两镜首帧种子相同；换场景不同；逐镜 seed 覆盖生效", async () => {
    await generateVideoShot(
      "u1",
      { negative: null, params: shotParams(), prompt: "镜头一" },
      { characters: CHARACTERS, filmId: "f1", filmShotId: "fs1", projectId: "p1", shotId: "s1" },
    );
    await generateVideoShot(
      "u1",
      {
        negative: null,
        params: shotParams({ sceneHeading: "场景1 · 天台", sceneId: "scene-1" }),
        prompt: "镜头二",
      },
      { characters: CHARACTERS, filmId: "f1", filmShotId: "fs2", projectId: "p1", shotId: "s2" },
    );
    const firstSeed = synthArg(0)["seed"];
    expect(synthArg(1)["seed"]).toBe(firstSeed);

    await generateVideoShot(
      "u1",
      { negative: null, params: shotParams({ sceneId: "scene-2" }), prompt: "镜头三" },
      { characters: CHARACTERS, filmId: "f1", filmShotId: "fs3", projectId: "p1", shotId: "s3" },
    );
    expect(synthArg(2)["seed"]).not.toBe(firstSeed);

    await generateVideoShot(
      "u1",
      {
        negative: null,
        params: shotParams({ sceneId: "scene-2", seed: 12_345 }),
        prompt: "镜头四",
      },
      { characters: CHARACTERS, filmId: "f1", filmShotId: "fs4", projectId: "p1", shotId: "s4" },
    );
    expect(synthArg(3)["seed"]).toBe(12_345);
  });

  it("工作流缺参考图端口时，首帧与视频入队 warnings 都保留并回传（供影片日志落读数）", async () => {
    synth.mockResolvedValueOnce({
      imageUrl: "/api/generated/ff.png",
      inputImageName: "ff.png",
      taskId: "ff",
      warnings: ["首帧图类工作流没有连接参考图端口"],
    });
    createTask.mockResolvedValueOnce({
      taskId: "video-task",
      warnings: ["视频工作流没有连接参考图端口"],
    });
    const result = await generateVideoShot(
      "u1",
      { negative: null, params: shotParams(), prompt: "小满站在天台" },
      { characters: CHARACTERS, filmId: "f1", filmShotId: "fs1", projectId: "p1", shotId: "s1" },
    );
    expect(result.warnings).toEqual([
      "首帧图类工作流没有连接参考图端口",
      "视频工作流没有连接参考图端口",
    ]);
  });

  it("已有定稿首帧时不重合成，但视频步骤仍带角色参考图与稳定种子", async () => {
    await generateVideoShot(
      "u1",
      {
        negative: null,
        params: shotParams({ firstFrame: "/api/generated/frame.png" }),
        prompt: "小满站在天台",
      },
      { characters: CHARACTERS, filmId: "f1", filmShotId: "fs1", projectId: "p1", shotId: "s1" },
    );

    expect(synth).not.toHaveBeenCalled();
    const video = callValues();
    expect(video["referenceImages"]).toContain("/portrait.png");
    expect(video["firstFrame"]).toBe("/api/generated/frame.png");
    expect(Number.isSafeInteger(video["seed"])).toBe(true);
  });
});
