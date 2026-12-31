// 表演参考生成：视频成功后顺手抽中段代表帧；抽帧失败保留视频但 frameUrl 为空。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createTask, extractMidFrame, taskRepo, cancelTask, resolveFirstFrame } = vi.hoisted(() => ({
  createTask: vi.fn((_input: unknown) => Promise.resolve({ taskId: "task-acting" })),
  extractMidFrame: vi.fn((_url: string, _seconds: number) =>
    Promise.resolve<string | null>("/api/generated/films/frames/a.jpg"),
  ),
  taskRepo: {
    findExecutionProgress: vi.fn((_id: string) =>
      Promise.resolve({
        resultImages: [{ localPath: "/api/generated/acting.mp4", mediaType: "video" }],
        status: "SUCCEEDED",
      }),
    ),
  },
  cancelTask: vi.fn((_id: string) => Promise.resolve(undefined)),
  resolveFirstFrame: vi.fn((value: string) => Promise.resolve(value)),
}));

vi.mock("~/lib/core/repository-task", () => ({ taskRepository: taskRepo }));
vi.mock("~/lib/workshop/workflow-run.server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory16(createTask),
);
vi.mock("~/lib/comfyui/enqueue", () => ({ cancelTask }));
vi.mock("./first-frame", () => ({ resolveFilmFirstFrame: resolveFirstFrame }));
vi.mock("./tail-frame", () => ({ extractMidFrameUrl: extractMidFrame }));

import { ACTING_REF_DURATION, generateActingReference } from "./acting-reference";

const CHARACTER = {
  ageGender: "",
  appearance: "银发",
  costume: "黑风衣",
  id: "c1",
  name: "阿宁",
  negativePrompt: "",
  params: {},
  personality: "",
  portraitUrl: "/api/generated/portrait.png",
  positivePrompt: "",
  styleTags: [],
  temperament: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  createTask.mockResolvedValue({ taskId: "task-acting" });
  taskRepo.findExecutionProgress.mockResolvedValue({
    resultImages: [{ localPath: "/api/generated/acting.mp4", mediaType: "video" }],
    status: "SUCCEEDED",
  });
  extractMidFrame.mockResolvedValue("/api/generated/films/frames/a.jpg");
});

describe("generateActingReference · 代表帧", () => {
  it("视频生成成功后按中段秒数抽一张代表帧，与视频地址一起返回", async () => {
    const res = await generateActingReference({
      character: CHARACTER,
      projectId: "proj_1",
      userId: "u1",
      videoWorkflowId: "wf-v",
    });
    expect(res).toEqual({
      frameUrl: "/api/generated/films/frames/a.jpg",
      videoUrl: "/api/generated/acting.mp4",
    });
    expect(extractMidFrame).toHaveBeenCalledWith(
      "/api/generated/acting.mp4",
      ACTING_REF_DURATION / 2,
    );
  });

  it("抽帧失败仍返回视频（frameUrl null），不把视频冒充成图片", async () => {
    extractMidFrame.mockResolvedValueOnce(null);
    const res = await generateActingReference({
      character: CHARACTER,
      projectId: "proj_1",
      userId: "u1",
      videoWorkflowId: "wf-v",
    });
    expect(res).toEqual({ frameUrl: null, videoUrl: "/api/generated/acting.mp4" });
  });

  it("没有定妆照 / 视频工作流 → null 且不建任务", async () => {
    await expect(
      generateActingReference({
        character: { ...CHARACTER, portraitUrl: "" },
        projectId: "proj_1",
        userId: "u1",
        videoWorkflowId: "wf-v",
      }),
    ).resolves.toBeNull();
    expect(createTask).not.toHaveBeenCalled();
  });
});
