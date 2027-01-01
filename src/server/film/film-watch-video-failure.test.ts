/* 逐镜视频监看：单镜失败只落失败原因，skipCompose 下部分失败把影片收口为 FAILED 以保留已成功镜头。 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  findById,
  listByFilm,
  updateProgress,
  markFailedShot,
  patchShotParams,
  updateShotFromTask,
  findProgress,
  appendFilmLog,
  markFilmFailed,
} = vi.hoisted(() => ({
  findById: vi.fn(),
  listByFilm: vi.fn(),
  updateProgress: vi.fn(),
  markFailedShot: vi.fn(),
  patchShotParams: vi.fn(),
  updateShotFromTask: vi.fn(),
  findProgress: vi.fn(),
  appendFilmLog: vi.fn(),
  markFilmFailed: vi.fn(),
}));

vi.mock("~/lib/db", () => ({ db: { transaction: vi.fn() } }));
vi.mock("~/lib/core/repository", () => ({
  filmRepository: {
    findById,
    updateProgress,
    markFailed: markFilmFailed,
  },
  filmShotRepository: {
    listByFilm,
    updateFromTask: updateShotFromTask,
    patchParams: patchShotParams,
    markFailed: markFailedShot,
  },
  taskRepository: { findExecutionProgressMany: findProgress },
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory30(),
);
vi.mock("~/lib/db-schema-ready", () => ({ isSchemaReady: () => true }));
vi.mock("~/lib/comfyui/enqueue", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory38(),
);
vi.mock("~/lib/with-timeout", () => ({ sleep: vi.fn(() => Promise.resolve()) }));
vi.mock("~/lib/sqlite/sqlite-busy-retry", () => ({
  runWithSqliteBusyRetry: (fn: () => Promise<unknown>) => fn(),
}));
vi.mock("./film-log", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory37(appendFilmLog),
);
vi.mock("./audio-task", () => ({ syncShotAudio: vi.fn(() => Promise.resolve()) }));
vi.mock("./compose-film", () => ({ composeFilm: vi.fn(() => Promise.resolve()) }));

import { logger } from "~/lib/core/logger";
import { watchFilm } from "./film-watch";

function shot(over: Record<string, unknown>) {
  return {
    id: "shot-1",
    shotId: "s1",
    status: "RUNNING",
    progress: 0,
    taskId: null,
    params: {},
    ...over,
  };
}

describe("watchFilm 逐镜视频失败收口", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findById.mockResolvedValue({ id: "film-1", status: "GENERATING" });
    updateProgress.mockResolvedValue(undefined);
    markFilmFailed.mockResolvedValue(undefined);
    patchShotParams.mockResolvedValue(undefined);
    updateShotFromTask.mockResolvedValue(undefined);
    appendFilmLog.mockResolvedValue(undefined);
  });

  it("单镜失败保留已成功镜头：写不可重试原因，skipCompose 时影片判 FAILED 等只补失败镜头", async () => {
    listByFilm.mockResolvedValue([
      shot({ id: "row-1", shotId: "s1", status: "SUCCEEDED", progress: 100 }),
      shot({ id: "row-2", shotId: "s2", status: "RUNNING", taskId: "task-2" }),
    ]);
    findProgress.mockResolvedValue([
      { id: "task-2", status: "FAILED", progress: 100, error: "工作流不存在", resultImages: null },
    ]);

    await watchFilm("film-1", { skipCompose: true });

    expect(updateShotFromTask).toHaveBeenCalledWith(
      "row-2",
      expect.objectContaining({ status: "FAILED" }),
    );
    expect(patchShotParams).toHaveBeenCalledWith(
      "row-2",
      expect.objectContaining({ videoError: "工作流不存在", videoNonRetryable: true }),
    );
    expect(markFilmFailed).toHaveBeenCalledWith("film-1", "1 个镜头生成失败");
    expect(appendFilmLog).toHaveBeenCalledWith(
      "film-1",
      "error",
      expect.stringContaining("只补失败镜头"),
    );
  });

  it("任务超时：镜头如实标 TIMEOUT，原因写超时，影片失败摘要写超时", async () => {
    listByFilm.mockResolvedValue([
      shot({ id: "row-1", shotId: "s1", status: "SUCCEEDED", progress: 100 }),
      shot({ id: "row-2", shotId: "s2", status: "RUNNING", taskId: "task-2" }),
    ]);
    findProgress.mockResolvedValue([
      { id: "task-2", status: "TIMEOUT", progress: 100, error: "生成超时", resultImages: null },
    ]);

    await watchFilm("film-1", { skipCompose: true });

    expect(updateShotFromTask).toHaveBeenCalledWith(
      "row-2",
      expect.objectContaining({ status: "TIMEOUT" }),
    );
    expect(patchShotParams).toHaveBeenCalledWith(
      "row-2",
      expect.objectContaining({ videoError: "生成超时", videoNonRetryable: false }),
    );
    expect(markFilmFailed).toHaveBeenCalledWith("film-1", "1 个镜头生成超时");
    expect(appendFilmLog).toHaveBeenCalledWith("film-1", "error", expect.stringContaining("超时"));
  });

  it("未知任务状态记 warn 并暂按排队处理，不静默吞掉", async () => {
    listByFilm.mockResolvedValue([
      shot({ id: "row-1", shotId: "s1", status: "QUEUED", taskId: "task-1" }),
    ]);
    findProgress.mockResolvedValue([
      { id: "task-1", status: "SOMETHING_NEW", progress: 10, resultImages: null },
    ]);

    await watchFilm("film-1", { skipCompose: true });

    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      expect.stringContaining("未知状态「SOMETHING_NEW」"),
    );
  });

  it("全部成功且 skipCompose：不判失败，停在 GENERATING 等成片阶段合成", async () => {
    listByFilm.mockResolvedValue([
      shot({ id: "row-1", shotId: "s1", status: "SUCCEEDED", progress: 100 }),
    ]);
    findProgress.mockResolvedValue([]);

    await watchFilm("film-1", { skipCompose: true });

    expect(markFilmFailed).not.toHaveBeenCalled();
    expect(appendFilmLog).toHaveBeenCalledWith(
      "film-1",
      "info",
      expect.stringContaining("等待成片阶段合成"),
    );
  });
});
