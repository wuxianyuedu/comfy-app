/**
 * 逐镜口型任务（ISSUE #6262）：上传音轨 → 替换 {{audio}} → 落带 RAW 执行载荷的任务行。
 * 只桩外部能力，断言「音频真的进了工作流 + 落点字段可追」这一层。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const createQueuedMock = vi.hoisted(() =>
  vi.fn((_input: Record<string, unknown>) => Promise.resolve({ id: "task-lip" })),
);
const kickQueueMock = vi.hoisted(() => vi.fn(() => undefined));
const uploadMock = vi.hoisted(() =>
  vi.fn((_buffer: Buffer, _filename: string) => Promise.resolve("uploaded-audio.mp3")),
);
const fetchToBufferMock = vi.hoisted(() =>
  vi.fn((_ref: string) => Promise.resolve(Buffer.from("audio-bytes"))),
);
const substituteMock = vi.hoisted(() =>
  vi.fn<(template: unknown, vars: Record<string, unknown>) => Record<string, unknown>>(
    (_template, vars) => ({
      "1": { class_type: "LoadAudio", inputs: { ...vars } },
    }),
  ),
);

vi.mock("~/lib/core/repository", () => ({
  taskRepository: { createQueued: createQueuedMock },
}));
vi.mock("~/lib/comfyui/executor-mode", () => ({
  resolveExecutorClaim: vi.fn(() => "inline"),
}));
vi.mock("~/lib/comfyui/executor-continuation", () => ({ kickQueue: kickQueueMock }));
vi.mock("~/server/workshop/comfyui", () => ({
  fetchToBuffer: fetchToBufferMock,
  uploadComfyImage: uploadMock,
}));
vi.mock("~/lib/workshop/workflow-placeholder", () => ({
  substitutePlaceholders: substituteMock,
}));

import { createLipSyncVideoTask, lipSyncAudioFileName } from "./lip-sync-task";

beforeEach(() => {
  vi.clearAllMocks();
  uploadMock.mockResolvedValue("uploaded-audio.mp3");
  fetchToBufferMock.mockResolvedValue(Buffer.from("audio-bytes"));
  substituteMock.mockImplementation((_template: unknown, vars: Record<string, unknown>) => ({
    "1": { class_type: "LoadAudio", inputs: { ...vars } },
  }));
  createQueuedMock.mockResolvedValue({ id: "task-lip" });
});

describe("lipSyncAudioFileName", () => {
  it("按音轨扩展名命名上传文件；认不出按 wav", () => {
    expect(lipSyncAudioFileName("https://cdn.example/voice.mp3?token=1")).toMatch(/\.mp3$/);
    expect(lipSyncAudioFileName("/api/generated/voice.flac")).toMatch(/\.flac$/);
    expect(lipSyncAudioFileName("https://cdn.example/voice")).toMatch(/\.wav$/);
  });
});

describe("createLipSyncVideoTask", () => {
  it("音轨上传后真的进 {{audio}}，任务落点带 projectId / shotId / via=lipSync", async () => {
    const taskId = await createLipSyncVideoTask({
      audioRef: "https://cdn.example/voice.mp3",
      imageName: "frame-uploaded.png",
      negative: "blurry",
      params: { fps: 16, frames: 49 },
      projectId: "p1",
      prompt: "对白镜头",
      shotId: "shot-1",
      template: { "1": { inputs: { audio: "{{audio}}" } } },
      userId: "u1",
    });

    expect(taskId).toBe("task-lip");
    expect(fetchToBufferMock).toHaveBeenCalledWith("https://cdn.example/voice.mp3");
    expect(uploadMock).toHaveBeenCalledWith(
      Buffer.from("audio-bytes"),
      expect.stringMatching(/\.mp3$/),
    );
    expect(substituteMock).toHaveBeenCalledWith(
      { "1": { inputs: { audio: "{{audio}}" } } },
      expect.objectContaining({
        audio: "uploaded-audio.mp3",
        image: "frame-uploaded.png",
        prompt: "对白镜头",
      }),
    );
    expect(createQueuedMock).toHaveBeenCalledWith({
      claimedBy: "inline",
      execPayload: {
        "1": {
          class_type: "LoadAudio",
          inputs: {
            audio: "uploaded-audio.mp3",
            image: "frame-uploaded.png",
            negative: "blurry",
            prompt: "对白镜头",
          },
        },
      },
      negativePrompt: "blurry",
      params: {
        audioRef: "https://cdn.example/voice.mp3",
        fps: 16,
        frames: 49,
        negative: "blurry",
        prompt: "对白镜头",
        videoVia: "lipSync",
      },
      projectId: "p1",
      prompt: "对白镜头",
      shotId: "shot-1",
      type: "video",
      userId: "u1",
      workflowName: "口型同步工作流",
    });
    expect(kickQueueMock).toHaveBeenCalledTimes(1);
  });

  it("工作流不可执行 ⇒ 建行前抛错（不留 QUEUED 孤儿）", async () => {
    substituteMock.mockReturnValueOnce({});
    await expect(
      createLipSyncVideoTask({
        audioRef: "https://cdn.example/voice.mp3",
        imageName: "frame.png",
        prompt: "对白镜头",
        template: {},
        userId: "u1",
      }),
    ).rejects.toThrow("口型工作流没有可执行内容");
    expect(createQueuedMock).not.toHaveBeenCalled();
    expect(kickQueueMock).not.toHaveBeenCalled();
  });
});
