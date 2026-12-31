// 成片镜头提交：逐镜 lipSync=off 走图生视频并在日志留读数；影片级口型模板透传到视频编排。
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  markQueued,
  patchParams,
  markFailed,
  appendFilmLog,
  prepareShotAudio,
  ensureShotAudio,
  generateVideoShot,
  resolveTemplate,
  cancelTask,
} = vi.hoisted(() => ({
  markQueued: vi.fn(() => Promise.resolve()),
  patchParams: vi.fn<(shotId: string, patch: Record<string, unknown>) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  markFailed: vi.fn(() => Promise.resolve()),
  appendFilmLog: vi.fn(() => Promise.resolve()),
  prepareShotAudio: vi.fn(() => Promise.resolve({ audioPath: "", error: "" })),
  ensureShotAudio: vi.fn(() => Promise.resolve({ audioPath: "", error: "", taskId: "" })),
  generateVideoShot: vi.fn<
    (
      userId: string,
      shot: Record<string, unknown>,
      refs: Record<string, unknown>,
    ) => Promise<{
      lipSyncFallback?: string;
      taskId: string;
      via: "lipSync" | "i2v";
      warnings?: Array<string>;
    }>
  >(),
  resolveTemplate: vi.fn(),
  cancelTask: vi.fn(() => Promise.resolve()),
}));

vi.mock("~/lib/core/repository", () => ({
  filmShotRepository: { markQueued, patchParams, markFailed },
}));
vi.mock("~/lib/core/repository-production", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory69(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);
vi.mock("~/lib/comfyui/enqueue", () => ({ cancelTask }));
vi.mock("./film-log", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory37(appendFilmLog),
);
vi.mock("./audio-task", () => ({ ensureShotAudio, prepareShotAudio }));
vi.mock("./film-lip-sync", () => ({ resolveFilmLipSyncTemplate: resolveTemplate }));
vi.mock("./film-shot", () => ({ generateVideoShot }));

import { launchFilmShot } from "./shot-launch";

const TEMPLATE = { "1": { inputs: { audio: "{{audio}}" } } };

async function launch(params: Record<string, unknown>) {
  return launchFilmShot({
    filmId: "f1",
    filmLipSyncWorkflowId: "wf-lip",
    production: null,
    projectId: "p1",
    shot: {
      id: "fs1",
      negative: null,
      order: 0,
      params,
      prompt: "对白镜头",
      shotId: "s1",
    },
    userId: "u1",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveTemplate.mockResolvedValue({ source: "film", template: TEMPLATE, workflowId: "wf-lip" });
  generateVideoShot.mockResolvedValue({
    taskId: "task-1",
    via: "i2v",
    lipSyncFallback: "已手动关闭口型同步：本镜走图生视频，口型未由音频驱动。",
  });
  prepareShotAudio.mockResolvedValue({ audioPath: "", error: "" });
});

describe("launchFilmShot · 逐镜口型开关", () => {
  it("lipSync=off：不先等音频（不等口型前置），走 i2v 并把回落读数写进 params 与影片日志", async () => {
    const result = await launch({
      audioPath: "/api/generated/voice.wav",
      lipSync: "off",
      videoWorkflowId: "wf-v",
    });
    expect(result.ok).toBe(true);
    expect(prepareShotAudio).not.toHaveBeenCalled();
    expect(ensureShotAudio).toHaveBeenCalled();
    const [, shotArg, refsArg] = generateVideoShot.mock.calls[0]!;
    expect(shotArg["params"]).toMatchObject({ lipSync: "off" });
    expect(refsArg).toMatchObject({
      lipSyncTemplate: TEMPLATE,
      lipSyncTemplateResolved: true,
    });
    const patchArg = patchParams.mock.calls[0]?.[1];
    expect(patchArg).toMatchObject({ videoVia: "i2v" });
    expect(String(patchArg?.["lipSyncNotice"])).toContain("已手动关闭口型同步");
    expect(appendFilmLog).toHaveBeenCalledWith(
      "f1",
      "warn",
      expect.stringContaining("口型回落：已手动关闭口型同步"),
    );
  });

  it("有对白且走口型：先等音频（prepareShotAudio wantLipSync=true）", async () => {
    generateVideoShot.mockResolvedValue({ taskId: "lip-1", via: "lipSync" });
    await launch({ audioPath: "/api/generated/voice.wav", videoWorkflowId: "wf-v" });
    expect(prepareShotAudio).toHaveBeenCalledWith(
      expect.objectContaining({ filmId: "f1", shotId: "fs1", userId: "u1" }),
    );
  });

  it("口型配置解析 warning 随镜头 warnings 回传并落日志", async () => {
    resolveTemplate.mockResolvedValue({
      source: "none",
      template: null,
      warning: "影片配置的口型工作流 wf-lip 已停用 ⇒ 已回落为未配置",
      workflowId: "",
    });
    generateVideoShot.mockResolvedValue({ taskId: "t2", via: "i2v" });
    const result = await launch({ audioPath: "/api/generated/voice.wav", videoWorkflowId: "wf-v" });
    expect(result.warnings?.join("")).toContain("wf-lip 已停用");
    expect(appendFilmLog).toHaveBeenCalledWith(
      "f1",
      "warn",
      expect.stringContaining("wf-lip 已停用"),
    );
  });
});
