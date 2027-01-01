// 成片合成首查延到下一个宏任务：避免与引擎本拍 run 回写事务在同一轮微任务链相撞。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { claimFilmStart, composeFilm, findById } = vi.hoisted(() => ({
  claimFilmStart: vi.fn(() => Promise.resolve(true)),
  composeFilm: vi.fn(() => Promise.resolve({ status: "done" })),
  findById: vi.fn(() => Promise.resolve({ id: "film-1", status: "GENERATING" })),
}));
vi.mock("~/lib/core/repository-production", () => ({
  productionRepository: { claimFilmStart },
}));
vi.mock("~/lib/core/repository", () => ({ filmRepository: { findById } }));
vi.mock("~/server/film/compose-film", () => ({ composeFilm }));
vi.mock("~/server/agent/review", () => ({
  regenerateShot: vi.fn(),
  reviewContent: vi.fn(),
  reviewShotImage: vi.fn(),
}));
vi.mock("~/server/agent/run-film-recovery", () => ({ recoverFilmStart: vi.fn() }));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory46(),
);

import { DEFAULT_PRODUCTION_RUN } from "~/lib/production/run-types";
import { execFilm } from "./run-engine-execs-shot";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("execFilm 复用已就绪逐镜视频", () => {
  it("返回本拍结果前不启动 composeFilm；下一个宏任务才调用", async () => {
    const run = {
      ...DEFAULT_PRODUCTION_RUN,
      status: "running" as const,
      videoFilmId: "film-1",
    };

    const res = await execFilm("u1", "p1", run);

    expect(res.ok).toBe(true);
    expect(res.run?.filmStartedAt).not.toBe("");
    expect(composeFilm).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(composeFilm).toHaveBeenCalledWith("film-1");
    });
  });
});
