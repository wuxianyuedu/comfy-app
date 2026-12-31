// 成片口型路由：配了口型模板 + 有对白音轨走口型任务；lipSync=off 强制图生视频并留回落读数。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createTask, createLipSync, relay, template } = vi.hoisted(() => ({
  createTask: vi.fn<(input: unknown) => Promise<{ taskId: string }>>(() =>
    Promise.resolve({ taskId: "video-task" }),
  ),
  createLipSync: vi.fn<(input: Record<string, unknown>) => Promise<string>>(() =>
    Promise.resolve("lip-task"),
  ),
  relay: vi.fn(() => Promise.resolve(null)),
  template: vi.fn<() => unknown>(() => null),
}));

vi.mock("~/lib/workshop/workflow-run.server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory16(createTask),
);
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory52(),
);
vi.mock("~/server/workshop/comfyui", async () => {
  const actual = await import("~/lib/film/lip-sync");
  return {
    lipSyncFallbackNotice: actual.lipSyncFallbackNotice,
    shouldUseLipSyncChannel: actual.shouldUseLipSyncChannel,
    lipSyncWorkflowTemplate: template,
  };
});
vi.mock("./first-frame", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory32(),
);
vi.mock("./tail-frame", () => ({
  extractTailFrameUrl: relay,
  resolveFilmTailFrameSource: vi.fn(() => Promise.resolve({})),
}));
vi.mock("./lip-sync-task", () => ({ createLipSyncVideoTask: createLipSync }));

import { generateVideoShot } from "./film-shot";

const LIP_TEMPLATE = { "1": { inputs: { audio: "{{audio}}" } } };

function params(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    audioPath: "/api/generated/voice.wav",
    firstFrame: "/api/generated/frame.png",
    videoWorkflowId: "wf-v",
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  createTask.mockResolvedValue({ taskId: "video-task" });
  createLipSync.mockResolvedValue("lip-task");
  relay.mockResolvedValue(null);
  template.mockReturnValue(null);
});

describe("generateVideoShot · 口型通道路由", () => {
  it("配了口型工作流 + 有对白音轨 ⇒ 走口型任务并透传生效模板", async () => {
    const result = await generateVideoShot(
      "u1",
      { negative: null, params: params(), prompt: "对白镜头" },
      { lipSyncTemplate: LIP_TEMPLATE, lipSyncTemplateResolved: true },
    );
    expect(result.via).toBe("lipSync");
    expect(result.taskId).toBe("lip-task");
    expect(createTask).not.toHaveBeenCalled();
    expect(createLipSync).toHaveBeenCalledWith(
      expect.objectContaining({
        audioRef: "/api/generated/voice.wav",
        template: LIP_TEMPLATE,
      }),
    );
  });

  it("逐镜 lipSync=off ⇒ 走图生视频、不调口型任务，并留下可见回落读数", async () => {
    const result = await generateVideoShot(
      "u1",
      { negative: null, params: params({ lipSync: "off" }), prompt: "对白镜头" },
      { lipSyncTemplate: LIP_TEMPLATE, lipSyncTemplateResolved: true },
    );
    expect(result.via).toBe("i2v");
    expect(createLipSync).not.toHaveBeenCalled();
    expect(createTask).toHaveBeenCalledTimes(1);
    expect(result.lipSyncFallback).toContain("已手动关闭口型同步");
  });

  it("lipSync=on 但没配口型工作流 ⇒ 回落图生视频并提示", async () => {
    const result = await generateVideoShot("u1", {
      negative: null,
      params: params({ lipSync: "on" }),
      prompt: "对白镜头",
    });
    expect(result.via).toBe("i2v");
    expect(result.lipSyncFallback).toContain("已开启口型同步");
  });
});
