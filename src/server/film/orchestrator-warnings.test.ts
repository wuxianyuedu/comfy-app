import { beforeEach, describe, expect, it, vi } from "vitest";

const filmRepo = vi.hoisted(() => ({
  claimGenerating: vi.fn((_id: string) => Promise.resolve(true)),
  findById: vi.fn<(id: string) => Promise<unknown>>(),
}));
const shotRepo = vi.hoisted(() => ({
  listByFilm: vi.fn<(filmId: string, _opts?: unknown) => Promise<Array<unknown>>>(() =>
    Promise.resolve([]),
  ),
  markFailed: vi.fn((_shotId: string) => undefined),
  markFailedShotsIdle: vi.fn((_filmId: string) => undefined),
  markQueued: vi.fn((_shotId: string, _taskId: string) => undefined),
  patchParams: vi.fn((_shotId: string, _patch: Record<string, unknown>) => undefined),
}));
const appendLogMock = vi.hoisted(() =>
  vi.fn((_id: string, _level: string, _msg: string) => Promise.resolve(undefined)),
);
const generateVideoShotMock = vi.hoisted(() =>
  vi.fn<
    (
      _userId: string,
      _shot: Record<string, unknown>,
      _opts?: Record<string, unknown>,
    ) => Promise<{
      continuityNotice?: string;
      taskId: string;
      via: string;
      warnings?: Array<string>;
    }>
  >(),
);
const ensureShotAudioMock = vi.hoisted(() =>
  vi.fn((_userId: string, _filmId: string, _shotId: string, _params: unknown) =>
    Promise.resolve({ audioPath: "", error: "", taskId: "" }),
  ),
);

vi.mock("~/lib/core/repository", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory63(filmRepo, shotRepo),
);
vi.mock("~/lib/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory27(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory46(),
);
vi.mock("~/lib/comfyui/enqueue", () => ({
  cancelTask: vi.fn(() => Promise.resolve(undefined)),
  enqueue: vi.fn(),
}));
vi.mock("~/server/workshop/comfyui", () => ({
  lipSyncWorkflowTemplate: vi.fn(() => null),
}));
vi.mock("./film-log", () => ({ appendFilmLog: appendLogMock }));
vi.mock("./film-shot", () => ({ generateVideoShot: generateVideoShotMock }));
vi.mock("./film-watch", () => ({ watchFilm: vi.fn(() => Promise.resolve()) }));
vi.mock("./film-create", () => ({ createFilm: vi.fn(), createFilmFromProject: vi.fn() }));
vi.mock("./audio-task", () => ({
  ensureShotAudio: ensureShotAudioMock,
  prepareShotAudio: vi.fn(() => Promise.resolve({ audioPath: "", error: "" })),
}));

import { startFilm } from "./orchestrator";

beforeEach(() => {
  vi.clearAllMocks();
  filmRepo.claimGenerating.mockResolvedValue(true);
  shotRepo.listByFilm.mockResolvedValue([]);
  ensureShotAudioMock.mockResolvedValue({ audioPath: "", error: "", taskId: "" });
});

describe("startFilm — 入队未生效参数写入影片日志", () => {
  it("尾帧接力回落读数写进镜头 params 与影片日志", async () => {
    filmRepo.findById.mockResolvedValue({
      id: "f-relay",
      projectId: null,
      status: "GENERATING",
      userId: "u1",
    });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "s-relay",
        negative: null,
        order: 0,
        params: { continuityFromShotId: "s0", videoWorkflowId: "wf-v" },
        prompt: "海边日落",
        shotId: "shot-relay",
        status: "IDLE",
      },
    ]);
    generateVideoShotMock.mockResolvedValue({
      taskId: "task-relay",
      via: "i2v",
      continuityNotice: "尾帧接力：来源镜头 s0 的片段抽尾帧失败 ⇒ 回落定稿首帧。",
    });

    await startFilm("f-relay");

    expect(shotRepo.patchParams).toHaveBeenCalledWith(
      "s-relay",
      expect.objectContaining({
        continuityNotice: "尾帧接力：来源镜头 s0 的片段抽尾帧失败 ⇒ 回落定稿首帧。",
      }),
    );
    expect(appendLogMock).toHaveBeenCalledWith(
      "f-relay",
      "warn",
      expect.stringContaining("尾帧接力"),
    );
  });

  it("视频任务带回 warnings → 影片日志出现 warn 行（含字段与原因）", async () => {
    filmRepo.findById.mockResolvedValue({
      id: "f-warn",
      projectId: null,
      status: "GENERATING",
      userId: "u1",
    });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "s-warn",
        negative: "模糊",
        order: 0,
        params: { videoWorkflowId: "wf-v" },
        prompt: "海边日落",
        shotId: "shot-warn",
      },
    ]);
    generateVideoShotMock.mockResolvedValue({
      taskId: "task-warn",
      via: "i2v",
      warnings: ["负向提示词未生效：工作流没有连到对应端口的线"],
    });

    const result = await startFilm("f-warn");

    expect(result).toEqual({ warnings: ["负向提示词未生效：工作流没有连到对应端口的线"] });
    expect(appendLogMock).toHaveBeenCalledWith(
      "f-warn",
      "warn",
      "镜头 1 参数未生效：负向提示词未生效：工作流没有连到对应端口的线",
    );
  });
});
