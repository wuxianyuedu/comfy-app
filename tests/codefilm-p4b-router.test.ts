/** P4-B 路由执行者测试：8 个新 procedure 各真调用一次（挂载即欠执行者）+ 拒绝码。
 *
 *  渲染运行器与合成执行器在这里换成确定性假件（它们各有自己的行为测试）；
 *  仓储走真内存 SQLite（`vi.mock("~/server/db")`），验的是 router 接线与归属语义。
 */
import { describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "~/lib/core/logger";
import type * as AppRuntimeLogModule from "~/lib/log/app-runtime-log";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/log/app-runtime-log", async (importOriginal) => ({
  ...(await importOriginal<typeof AppRuntimeLogModule>()),
  createAppRuntimeLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
/* 与本单无关的既有 P1/P2/P3 出口：只验证接线，换成确定性假件。 */
vi.mock("~/lib/codefilm/contract-compiler.server", () => ({
  compileContract: vi.fn(() => Promise.resolve({ attempts: 1, contract: {} })),
}));
vi.mock("~/server/codefilm/orchestrator", () => ({
  runCodeFilm: vi.fn(() => Promise.resolve({ projectId: null, shotsWritten: 1, tasks: [] })),
}));
vi.mock("~/lib/core/repository-task", () => ({
  taskRepository: {
    findByIdsWithImages: vi.fn(() => Promise.resolve([])),
  },
}));
vi.mock("~/server/codefilm/season-orchestrator", () => ({
  renderSeason: vi.fn(() =>
    Promise.resolve({ episodesWritten: [1], seasonId: "season-1", shotsWritten: 1 }),
  ),
}));
vi.mock("~/server/codefilm/render-video", () => ({
  renderVideo: vi.fn(() =>
    Promise.resolve({ clipUrl: "/api/generated/films/test.mp4", outputPath: "/tmp/test.mp4" }),
  ),
}));
/* P4-B 的两个执行体：runner 与 compose 各自有行为测试，这里只验 router 接线。 */
vi.mock("~/server/codefilm/render-runner", () => ({
  startShotRender: vi.fn((film: { id: string }, shotId: string) =>
    Promise.resolve({ filmId: film.id, id: "render-1", shotId, status: "PENDING" }),
  ),
  cancelShotRender: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("~/server/codefilm/compose-codefilm", () => ({
  composeCodeFilm: vi.fn(() =>
    Promise.resolve({
      durationSec: 2,
      outputUrl: "/api/generated/films/codefilm_x.mp4",
      path: "/tmp/codefilm_x.mp4",
    }),
  ),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { codeFilmRouter } from "~/server/api/routers/code-film";
import { codeFilmRenderRepository } from "~/lib/core/repository-codefilm";
import { errorEnvelope, makeCtx } from "./helpers/trpc";
import { throughJsonWire } from "./helpers/wire-contract";
import { twoShotBlenderContractRaw } from "./helpers/codefilm-contract-fixture";

const caller = createCallerFactory(codeFilmRouter)(makeCtx());
const CONTRACT = throughJsonWire(twoShotBlenderContractRaw());

describe("codeFilm / P4-B 路由", () => {
  it("saveFilm 新建 + 覆盖保存（version+1）+ listFilms + getFilm + renders", async () => {
    const created = await caller.saveFilm({ contract: CONTRACT, title: "P4-B 片" });
    expect(created.version).toBe(1);
    expect(created.userId).toBe("user-a");

    const saved = await caller.saveFilm({
      contract: CONTRACT,
      id: created.id,
      title: "P4-B 片（第二版）",
    });
    expect(saved.version).toBe(2);

    const list = await caller.listFilms();
    expect(list.map((film) => film.id)).toContain(created.id);

    const detail = await caller.getFilm({ id: created.id });
    expect(detail.film.id).toBe(created.id);
    expect(detail.renders).toEqual([]);

    const renders = await caller.renders({ filmId: created.id });
    expect(renders).toEqual([]);

    const notFound = await errorEnvelope(caller.getFilm({ id: "nope" }));
    expect(notFound.code).toBe("NOT_FOUND");
  });

  it("renderShot 接线 + cancelRender 接线（runner 假件）", async () => {
    const film = await caller.saveFilm({ contract: CONTRACT, title: "渲染" });
    const row = await caller.renderShot({ filmId: film.id, shotId: "s1" });
    expect(row).toMatchObject({ filmId: film.id, shotId: "s1", status: "PENDING" });

    const cancelled = await caller.cancelRender({ renderId: "render-1" });
    expect(cancelled.cancelled).toBe(true);
  });

  it("adoptRender：只有 DONE 可设采用；PENDING 拒绝", async () => {
    const film = await caller.saveFilm({ contract: CONTRACT, title: "采用" });
    const done = await codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "h",
      filmId: film.id,
      shotId: "s1",
    });
    await codeFilmRenderRepository.markRunning(done.id, new Date());
    await codeFilmRenderRepository.finishIfRunning(done.id, {
      outputUrl: "/api/generated/films/done.mp4",
      status: "DONE",
    });
    const adopted = await caller.adoptRender({ renderId: done.id });
    expect(adopted).toEqual({ adopted: true, renderId: done.id });

    const pending = await codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "h",
      filmId: film.id,
      shotId: "s2",
    });
    const err = await errorEnvelope(caller.adoptRender({ renderId: pending.id }));
    expect(err.code).toBe("PRECONDITION_FAILED");
  });

  it("compose：有渲染在进行时 CONFLICT；空闲时接线到合成执行器", async () => {
    const film = await caller.saveFilm({ contract: CONTRACT, title: "合成" });
    const active = await codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "h",
      filmId: film.id,
      shotId: "s1",
    });
    const conflict = await errorEnvelope(caller.compose({ filmId: film.id }));
    expect(conflict.code).toBe("CONFLICT");

    await codeFilmRenderRepository.cancelIfActive(active.id);
    const result = await caller.compose({ filmId: film.id });
    expect(result.outputUrl).toContain("codefilm_");
  });

  it("机器面四口：startRender / renderStatus / cancelFilmRender / filmResult", async () => {
    const started = await caller.startRender({ contract: CONTRACT, title: "机器面" });
    expect(started.ok).toBe(true);
    expect(started.filmId).not.toBe("");
    expect(started.shots.length).toBeGreaterThan(0);

    const status = await caller.renderStatus({ filmId: started.filmId });
    expect(status.ok).toBe(true);
    expect(status.outcome).toBe("pending");

    const cancelled = await caller.cancelFilmRender({ renderId: "render-1" });
    expect(cancelled.ok).toBe(true);

    const film = await caller.filmResult({ filmId: started.filmId });
    expect(film.ok).toBe(true);
    expect(film.filmId).toBe(started.filmId);
    expect(Array.isArray(film.shots)).toBe(true);
  });
});
