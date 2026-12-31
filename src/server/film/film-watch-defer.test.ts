// 监看首拍必须等下一个宏任务：避免与 startFilm 调用方（run 引擎回写事务）同一轮微任务链相撞。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { findById } = vi.hoisted(() => ({ findById: vi.fn() }));
vi.mock("~/lib/db", () => ({ db: { transaction: vi.fn() } }));
vi.mock("~/lib/core/repository", () => ({
  filmRepository: { findById, markFailed: vi.fn(), updateProgress: vi.fn() },
  filmShotRepository: { listByFilm: vi.fn(), patchParams: vi.fn(), updateFromTask: vi.fn() },
  taskRepository: { findExecutionProgressMany: vi.fn() },
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory46(),
);
vi.mock("~/lib/db-schema-ready", () => ({ isSchemaReady: () => true }));
vi.mock("~/lib/comfyui/enqueue", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory38(),
);
vi.mock("~/lib/sqlite/sqlite-busy-retry", () => ({
  runWithSqliteBusyRetry: (fn: () => Promise<unknown>) => fn(),
}));
vi.mock("./film-log", () => ({ appendFilmLog: vi.fn(() => Promise.resolve()) }));
vi.mock("./audio-task", () => ({ syncShotAudio: vi.fn(() => Promise.resolve()) }));
vi.mock("./compose-film", () => ({ composeFilm: vi.fn(() => Promise.resolve()) }));

import { watchFilm } from "./film-watch";

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.filmWatchInFlight_v1 = new Map();
  findById.mockResolvedValue({ id: "f1", status: "CANCELLED" });
});

describe("watchFilm 首拍让出当前宏任务", () => {
  it("watchFilm 同步返回前不查库；下一个宏任务才开始首拍", async () => {
    const loop = watchFilm("f1");
    expect(findById).not.toHaveBeenCalled();
    await loop;
    expect(findById).toHaveBeenCalledTimes(1);
  });
});
