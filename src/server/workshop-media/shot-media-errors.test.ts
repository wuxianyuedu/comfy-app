/** 取消失败不再吞掉原因，回 `{ cancelled: false, error }` 并取底层 cause。 */
import { DrizzleQueryError } from "drizzle-orm/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  cancelFilm: vi.fn(),
  cancelTask: vi.fn(),
  filmFindById: vi.fn(),
  filmShotListByFilm: vi.fn(),
  getSession: vi.fn(),
  taskFindById: vi.fn(),
  updateState: vi.fn(),
}));

vi.mock("~/lib/core/repository", () => ({
  filmRepository: { findById: repo.filmFindById },
  filmShotRepository: { listByFilm: repo.filmShotListByFilm },
}));
vi.mock("~/lib/core/repository-task", () => ({
  taskRepository: { findById: repo.taskFindById },
}));
vi.mock("~/lib/comfyui/enqueue", () => ({ cancelTask: repo.cancelTask }));
vi.mock("~/server/film/orchestrator", () => ({ cancelFilm: repo.cancelFilm }));
vi.mock("~/server/workshop/repository", () => ({
  getSession: repo.getSession,
  updateState: repo.updateState,
}));

import { cancelMediaTask } from "./shot-media-status.server";

describe("cancelMediaTask 失败原因", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("卸载底层 Drizzle 包装：回底层原因且不带 SQL / 参数", async () => {
    repo.filmFindById.mockResolvedValueOnce(null);
    repo.cancelTask.mockRejectedValueOnce(
      new DrizzleQueryError(
        'delete from "task" where id = ?',
        ["t1"],
        new Error("database is locked"),
      ),
    );
    const result = await cancelMediaTask("t1");
    expect(result).toEqual({ cancelled: false, error: "取消任务：database is locked" });
  });

  it("取消成功仍回 cancelled: true", async () => {
    repo.filmFindById.mockResolvedValueOnce(null);
    repo.cancelTask.mockResolvedValueOnce(undefined);
    const result = await cancelMediaTask("t1");
    expect(result).toEqual({ cancelled: true });
  });
});
