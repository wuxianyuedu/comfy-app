import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeProductionRun } from "~/lib/production/run-types";

const orchestrator = vi.hoisted(() => ({
  createFilmFromProject: vi.fn((_input: Record<string, unknown>) =>
    Promise.resolve({ id: "film-1", shots: 3 }),
  ),
  startFilm: vi.fn((_id: string, _opts?: unknown) => Promise.resolve(undefined)),
}));
vi.mock("~/server/film/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory07(orchestrator),
);

const filmRepo = vi.hoisted(() => ({
  findById: vi.fn<(id: string) => Promise<unknown>>(),
  markFailed: vi.fn((_id: string, _detail?: string) => Promise.resolve(undefined)),
}));
const shotRepo = vi.hoisted(() => ({
  listByFilm: vi.fn<(_filmId: string) => Promise<Array<Record<string, unknown>>>>(() =>
    Promise.resolve([]),
  ),
  resetRejectedShots: vi.fn<
    (
      _filmId: string,
      _opts?: { shotId?: string },
    ) => Promise<Array<{ id: string; shotId: string | null }>>
  >(() => Promise.resolve([])),
}));
vi.mock("~/lib/core/repository", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory63(filmRepo, shotRepo),
);
const sleepMock = vi.hoisted(() => vi.fn(() => Promise.resolve(undefined)));
vi.mock("~/lib/with-timeout", () => ({ sleep: sleepMock }));
const logger = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory17(logger),
);

import { execVideos } from "./run-videos";

const VIEW = {
  characterCount: 0,
  characters: [],
  filmRendered: false,
  hasScript: true,
  scriptDigest: "",
  shots: [],
};

const threeShotFilm = (failedParams: Record<string, unknown>) => [
  { id: "fs1", order: 0, params: {}, shotId: "a", status: "SUCCEEDED" },
  {
    id: "fs2",
    order: 1,
    params: failedParams,
    shotId: "b",
    status: "FAILED",
  },
  { id: "fs3", order: 2, params: {}, shotId: "c", status: "SUCCEEDED" },
];

const runWithFilm = (attempts: Record<string, number>, over: Record<string, unknown> = {}) => ({
  ...normalizeProductionRun({ status: "running" }),
  videoFilmId: "film-1",
  videoStartedAt: "2026-12-24T00:00:00.000Z",
  videoAttempts: attempts,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  orchestrator.createFilmFromProject.mockResolvedValue({ id: "film-1", shots: 3 });
  orchestrator.startFilm.mockResolvedValue(undefined);
  filmRepo.markFailed.mockResolvedValue(undefined);
});

describe("execVideos · 部分失败只补失败镜头", () => {
  it("三镜里第 2 镜失败：复用同一影片只重出失败镜头，不再新建影片", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "FAILED" });
    shotRepo.listByFilm.mockResolvedValue(
      threeShotFilm({ videoError: "显存不足", videoNonRetryable: false }),
    );
    const run = runWithFilm({ a: 1, b: 1, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(true);
    expect(orchestrator.createFilmFromProject).not.toHaveBeenCalled();
    expect(orchestrator.startFilm).toHaveBeenCalledTimes(1);
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-1", { skipCompose: true });
    expect(sleepMock).toHaveBeenCalledWith(2000);
    expect(res.run?.videoFilmId).toBe("film-1");
    expect(res.run?.videoStartedAt).toBe("2026-12-24T00:00:00.000Z");
    expect(res.run?.videoAttempts).toEqual({ a: 1, b: 2, c: 1 });
    expect(res.summary).toContain("镜头 2：显存不足");
    expect(res.summary).toContain("只重跑失败镜头");
  });

  it("影片还在 GENERATING（部分失败未收口）：先落 FAILED 再调 startFilm 续跑", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue(
      threeShotFilm({ videoError: "超时", videoNonRetryable: false }),
    );
    const run = runWithFilm({ a: 1, b: 2, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(true);
    expect(filmRepo.markFailed).toHaveBeenCalledWith(
      "film-1",
      expect.stringContaining("只重跑失败镜头"),
    );
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-1", { skipCompose: true });
    expect(sleepMock).toHaveBeenCalledWith(4000);
    expect(res.run?.videoAttempts["b"]).toBe(3);
  });

  it("前置条件错误一次判失败：写明原因与不会自动重试，仍保留影片认领", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "FAILED" });
    shotRepo.listByFilm.mockResolvedValue(
      threeShotFilm({ videoError: "工作流不存在：wf-9", videoNonRetryable: true }),
    );
    const run = runWithFilm({ a: 1, b: 1, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(false);
    expect(res.error).toContain("工作流不存在：wf-9");
    expect(res.error).toContain("前置条件错误，不会自动重试");
    expect(orchestrator.createFilmFromProject).not.toHaveBeenCalled();
    expect(orchestrator.startFilm).not.toHaveBeenCalled();
    expect(res.run ?? run).toMatchObject({ videoFilmId: "film-1" });
  });

  it("同一镜第三次失败：判失败并说明已达自动重试上限", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "FAILED" });
    shotRepo.listByFilm.mockResolvedValue(
      threeShotFilm({ videoError: "显存不足", videoNonRetryable: false }),
    );
    const run = runWithFilm({ a: 1, b: 3, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(false);
    expect(res.error).toContain("连续 3 次生成失败");
    expect(res.error).toContain("不会自动重试");
    expect(orchestrator.startFilm).not.toHaveBeenCalled();
  });

  it("TIMEOUT 镜头同样进入重试，摘要与收口说明写超时", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "GENERATING" });
    const shots = threeShotFilm({ videoError: "生成超时", videoNonRetryable: false });
    const timedOut = shots.map((item) =>
      item.shotId === "b" ? { ...item, status: "TIMEOUT" } : item,
    );
    shotRepo.listByFilm.mockResolvedValue(timedOut);
    const run = runWithFilm({ a: 1, b: 1, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(true);
    expect(res.summary).toContain("逐镜视频部分超时");
    expect(res.summary).toContain("镜头 2：生成超时");
    expect(res.summary).toContain("只重跑失败或超时镜头");
    expect(filmRepo.markFailed).toHaveBeenCalledWith(
      "film-1",
      "存在失败或超时镜头，准备只重跑失败或超时镜头",
    );
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-1", { skipCompose: true });
  });

  it("显式重新启动 run（次数表清空）续跑旧影片：不等退避，直接从第 1 次重新提交", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "FAILED" });
    shotRepo.listByFilm.mockResolvedValue(
      threeShotFilm({ videoError: "工作流不存在：wf-9", videoNonRetryable: true }),
    );
    const run = runWithFilm({});

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(true);
    expect(sleepMock).not.toHaveBeenCalled();
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-1", { skipCompose: true });
    expect(res.run?.videoAttempts).toEqual({ b: 1 });
    expect(res.summary).toContain("已重新提交并只重跑失败镜头");
  });

  it("还有镜头在排队/运行：只等待，不重复起片也不判失败", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue([
      { id: "fs1", order: 0, params: {}, shotId: "a", status: "SUCCEEDED" },
      { id: "fs2", order: 1, params: {}, shotId: "b", status: "FAILED" },
      { id: "fs3", order: 2, params: {}, shotId: "c", status: "RUNNING" },
    ]);
    const run = runWithFilm({ a: 1, b: 1, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res).toMatchObject({
      ok: true,
      skipLog: true,
      waiting: true,
      summary: "逐镜视频生成中",
    });
    expect(orchestrator.startFilm).not.toHaveBeenCalled();
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it("首次起片：记下影片 id 与每镜第 1 次尝试", async () => {
    const res = await execVideos("u1", "p1", normalizeProductionRun({ status: "running" }), VIEW, [
      "a",
      "b",
      "c",
    ]);

    expect(res.ok).toBe(true);
    expect(orchestrator.createFilmFromProject).toHaveBeenCalledTimes(1);
    expect(res.run).toMatchObject({
      videoAttempts: { a: 1, b: 1, c: 1 },
      videoFilmId: "film-1",
    });
  });

  it("建片后 startFilm 抛错：保留已建影片认领并落 FAILED，下一轮只补未就绪镜头", async () => {
    orchestrator.startFilm.mockRejectedValueOnce(new Error("认领影片时数据库忙"));

    const res = await execVideos("u1", "p1", normalizeProductionRun({ status: "running" }), VIEW, [
      "a",
      "b",
    ]);

    expect(res.ok).toBe(false);
    expect(res.error).toContain("认领影片时数据库忙");
    expect(res.run).toMatchObject({ videoFilmId: "film-1", videoAttempts: { a: 1, b: 1 } });
    expect(filmRepo.markFailed).toHaveBeenCalledWith(
      "film-1",
      expect.stringContaining("启动逐镜视频失败"),
    );
  });
});

describe("execVideos · 片段级审批与只重出被驳回镜头", () => {
  it("三镜全批：把片段决定写进 run，等待规划器推进合成前停点", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "fs1",
        order: 0,
        params: { clipDecision: "approved" },
        shotId: "a",
        status: "SUCCEEDED",
      },
      {
        id: "fs2",
        order: 1,
        params: { clipDecision: "approved" },
        shotId: "b",
        status: "SUCCEEDED",
      },
      {
        id: "fs3",
        order: 2,
        params: { clipDecision: "approved" },
        shotId: "c",
        status: "SUCCEEDED",
      },
    ]);
    const run = runWithFilm({ a: 1, b: 1, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(true);
    expect(res.run?.clipDecisions).toEqual({
      a: { decision: "approved", reason: "" },
      b: { decision: "approved", reason: "" },
      c: { decision: "approved", reason: "" },
    });
    expect(orchestrator.startFilm).not.toHaveBeenCalled();
  });

  it("三镜驳回第 2 镜：只重置被驳回镜头并重起同一影片", async () => {
    filmRepo.findById.mockResolvedValue({ id: "film-1", status: "GENERATING" });
    shotRepo.listByFilm.mockResolvedValue([
      {
        id: "fs1",
        order: 0,
        params: { clipDecision: "approved" },
        shotId: "a",
        status: "SUCCEEDED",
      },
      {
        id: "fs2",
        order: 1,
        params: { clipDecision: "rejected", clipRejectReason: "手部变形" },
        shotId: "b",
        status: "SUCCEEDED",
      },
      {
        id: "fs3",
        order: 2,
        params: { clipDecision: "approved" },
        shotId: "c",
        status: "SUCCEEDED",
      },
    ]);
    const run = runWithFilm({ a: 1, b: 1, c: 1 });

    const res = await execVideos("u1", "p1", run, VIEW, ["a", "b", "c"]);

    expect(res.ok).toBe(true);
    expect(res.skipLog).toBe(true);
    expect(res.waiting).toBe(true);
    expect(res.summary).toContain("第 2 镜");
    expect(filmRepo.markFailed).toHaveBeenCalledWith(
      "film-1",
      expect.stringContaining("被驳回片段"),
    );
    expect(shotRepo.resetRejectedShots).toHaveBeenCalledWith("film-1");
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-1", { skipCompose: true });
    expect(orchestrator.createFilmFromProject).not.toHaveBeenCalled();
  });
});
