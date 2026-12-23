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

vi.mock("~/lib/core/repository", () => ({
  filmRepository: filmRepo,
  filmShotRepository: shotRepo,
}));
vi.mock("~/lib/db", () => ({
  db: { transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn({}) },
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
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
