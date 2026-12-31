// 成片编排：按 film.projectId 读项目角色卡，把镜头出场角色的 LoRA 传给逐镜视频生成。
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
const prodRepo = vi.hoisted(() => ({
  getForUser: vi.fn<(userId: string, projectId: string) => Promise<unknown>>(() =>
    Promise.resolve(null),
  ),
}));
const generateVideoShotMock = vi.hoisted(() =>
  vi.fn<
    (
      _userId: string,
      _shot: Record<string, unknown>,
      _opts?: Record<string, unknown>,
    ) => Promise<{ taskId: string; via: string }>
  >(() => Promise.resolve({ taskId: "task-1", via: "i2v" })),
);

vi.mock("~/lib/core/repository", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory63(filmRepo, shotRepo),
);
vi.mock("~/lib/core/repository-production", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory49(prodRepo),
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
vi.mock("./film-log", () => ({ appendFilmLog: vi.fn(() => Promise.resolve(undefined)) }));
vi.mock("./film-shot", () => ({ generateVideoShot: generateVideoShotMock }));
vi.mock("./film-watch", () => ({ watchFilm: vi.fn(() => Promise.resolve()) }));
vi.mock("./film-create", () => ({ createFilm: vi.fn(), createFilmFromProject: vi.fn() }));
vi.mock("./audio-task", () => ({
  ensureShotAudio: vi.fn(() => Promise.resolve({ audioPath: "", error: "", taskId: "" })),
  prepareShotAudio: vi.fn(() => Promise.resolve({ audioPath: "", error: "" })),
}));

import { startFilm } from "./orchestrator";

beforeEach(() => {
  vi.clearAllMocks();
  filmRepo.claimGenerating.mockResolvedValue(true);
  shotRepo.listByFilm.mockResolvedValue([]);
  prodRepo.getForUser.mockResolvedValue(null);
});

describe("startFilm · 角色 LoRA 与表演参考", () => {
  it("按 shot.characterIds 顺序收集角色卡 LoRA 并传给 generateVideoShot", async () => {
    const film = { id: "f-lora", projectId: "p-lora", status: "GENERATING", userId: "u1" };
    filmRepo.findById.mockResolvedValue(film);
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "fs-1",
        negative: null,
        order: 0,
        params: { firstFrame: "frame.png", videoWorkflowId: "wf-v" },
        prompt: "镜头",
        shotId: "shot-1",
      },
    ]);
    prodRepo.getForUser.mockResolvedValue({
      characters: [
        { id: "c2", loraName: "lora-b", loraStrength: 0.4 },
        { id: "c1", loraName: "lora-a", loraStrength: 0.8 },
      ],
      shots: [{ id: "shot-1", characterIds: ["c1", "c2"] }],
    });

    await startFilm("f-lora");

    expect(prodRepo.getForUser).toHaveBeenCalledWith("u1", "p-lora");
    expect(generateVideoShotMock).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({
        loras: [
          { name: "lora-a", strength: 0.8 },
          { name: "lora-b", strength: 0.4 },
        ],
      }),
      expect.objectContaining({
        filmId: "f-lora",
        filmShotId: "fs-1",
        lipSyncTemplate: null,
        lipSyncTemplateResolved: true,
        projectId: "p-lora",
        shotId: "shot-1",
      }),
    );
  });

  it("按 shot.characterIds 收集表演参考视频传给 generateVideoShot（不拿代表帧冒充视频）", async () => {
    const film = { id: "f-perf", projectId: "p-perf", status: "GENERATING", userId: "u1" };
    filmRepo.findById.mockResolvedValue(film);
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "fs-1",
        negative: null,
        order: 0,
        params: { firstFrame: "frame.png", videoWorkflowId: "wf-v" },
        prompt: "镜头",
        shotId: "shot-1",
      },
    ]);
    prodRepo.getForUser.mockResolvedValue({
      characters: [
        {
          id: "c1",
          performanceUrl: "/api/generated/acting.mp4",
          performanceFrameUrl: "/api/generated/acting-frame.jpg",
        },
      ],
      shots: [{ id: "shot-1", characterIds: ["c1"] }],
    });

    await startFilm("f-perf");

    expect(generateVideoShotMock).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ performanceVideos: ["/api/generated/acting.mp4"] }),
      expect.objectContaining({
        filmId: "f-perf",
        filmShotId: "fs-1",
        lipSyncTemplate: null,
        lipSyncTemplateResolved: true,
        projectId: "p-perf",
        shotId: "shot-1",
      }),
    );
  });
});

describe("startFilm · 尾帧接力链调度", () => {
  it("首次只提交链头镜头，后续接力镜等前序完成后再由监看调度", async () => {
    filmRepo.findById.mockResolvedValue({
      id: "f-relay",
      projectId: null,
      status: "GENERATING",
      userId: "u1",
    });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "fs1",
        negative: null,
        order: 0,
        params: { videoWorkflowId: "wf-v" },
        prompt: "镜头一",
        shotId: "s1",
        status: "IDLE",
      },
      {
        id: "fs2",
        negative: null,
        order: 1,
        params: { continuityFromShotId: "s1", videoWorkflowId: "wf-v" },
        prompt: "镜头二",
        shotId: "s2",
        status: "IDLE",
      },
    ]);

    await startFilm("f-relay");

    expect(generateVideoShotMock).toHaveBeenCalledTimes(1);
    expect(generateVideoShotMock.mock.calls[0]?.[2]).toMatchObject({ filmShotId: "fs1" });
  });
});
