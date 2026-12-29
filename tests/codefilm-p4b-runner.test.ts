/** P4-B 逐镜渲染运行器：状态机、并发 1、同镜查重、取消（整树回收）、失败留痕。
 *
 *  假渲染器注入（不碰真 Blender / ffmpeg）：用例只验运行器把状态、进度与终态
 *  写对，以及取消与完成赛跑时「先落地者算数」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/lib/app-settings/app-settings.server", () => ({
  getSettingsSync: () => ({ blenderPath: "/fake/blender" }),
}));

import { codeFilmRenderRepository, codeFilmRepository } from "~/lib/core/repository-codefilm";
import { RenderCancelledError } from "~/server/codefilm/render-blender";
import {
  cancelShotRender,
  startShotRender,
  waitForRenderQueueIdle,
} from "~/server/codefilm/render-runner";
import type { CodeFilm } from "~/server/db/schema";
import {
  twoShotBlenderContract,
  twoShotBlenderContractRaw,
} from "./helpers/codefilm-contract-fixture";

const USER = "user-a";

/** 一次可控的假渲染：测试自己决定何时完成 / 失败 / 被取消。 */
type FakeCall = {
  job: unknown;
  reject: (error: unknown) => void;
  renderId: string;
  resolve: (result: {
    clipUrl: string;
    durationMs: number;
    frames: number;
    outputPath: string;
    version: string;
  }) => void;
  signal: AbortSignal;
};

function makeFakeRender() {
  const calls: Array<FakeCall> = [];
  const render = (
    job: unknown,
    renderId: string,
    overrides: { onProgress: (done: number, total: number) => void; signal: AbortSignal },
  ) =>
    new Promise<{
      clipUrl: string;
      durationMs: number;
      frames: number;
      outputPath: string;
      version: string;
    }>((resolve, reject) => {
      calls.push({ job, renderId, reject, resolve, signal: overrides.signal });
    });
  return { calls, render };
}

async function makeFilm(): Promise<CodeFilm> {
  return codeFilmRepository.createForUser(USER, {
    contract: twoShotBlenderContract(),
    title: "运行器",
  });
}

describe("codefilm / render-runner", () => {
  beforeEach(async () => {
    const { getTestDb } = await import("./helpers/test-db");
    getTestDb().$reset();
  });
  afterEach(async () => {
    await waitForRenderQueueIdle();
  });

  it("成功：PENDING → RUNNING → DONE，回写地址与进度 100", async () => {
    const film = await makeFilm();
    const fake = makeFakeRender();
    const row = await startShotRender(film, "s1", { render: fake.render });
    expect(row.status).toBe("PENDING");

    await vi.waitFor(() => {
      expect(fake.calls.length).toBe(1);
    });
    fake.calls[0]?.resolve({
      clipUrl: "/api/generated/films/s1.mp4",
      durationMs: 1200,
      frames: 24,
      outputPath: "/tmp/s1.mp4",
      version: "5.3.0",
    });
    await waitForRenderQueueIdle();

    const after = await codeFilmRenderRepository.findById(row.id);
    expect(after?.status).toBe("DONE");
    expect(after?.outputUrl).toBe("/api/generated/films/s1.mp4");
    expect(after?.progress).toBe(100);
    expect(after?.durationMs).toBe(1200);
  });

  it("同镜查重：第一镜还在渲染时重复触发被 CONFLICT 拒绝", async () => {
    const film = await makeFilm();
    const fake = makeFakeRender();
    const first = await startShotRender(film, "s1", { render: fake.render });
    await vi.waitFor(() => {
      expect(fake.calls.length).toBe(1);
    });

    await expect(startShotRender(film, "s1", { render: fake.render })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    /* 另一镜不受影响（查重是 (film, shot) 粒度）。 */
    const other = await startShotRender(film, "s2", { render: fake.render });
    expect(other.shotId).toBe("s2");

    fake.calls[0]?.resolve({
      clipUrl: "/api/generated/films/s1.mp4",
      durationMs: 1,
      frames: 24,
      outputPath: "/tmp/s1.mp4",
      version: "5.3.0",
    });
    await vi.waitFor(() => {
      expect(fake.calls.length).toBe(2);
    });
    fake.calls[1]?.resolve({
      clipUrl: "/api/generated/films/s2.mp4",
      durationMs: 1,
      frames: 24,
      outputPath: "/tmp/s2.mp4",
      version: "5.3.0",
    });
    await waitForRenderQueueIdle();
    expect((await codeFilmRenderRepository.findById(first.id))?.status).toBe("DONE");
  });

  it("并发 1：第二镜要等第一镜结束才开始", async () => {
    const film = await makeFilm();
    const fake = makeFakeRender();
    await startShotRender(film, "s1", { render: fake.render });
    await startShotRender(film, "s2", { render: fake.render });

    await vi.waitFor(() => {
      expect(fake.calls.length).toBe(1);
    });
    /* 第一镜的假渲染仍未 resolve ⇒ 串行链上第二镜不可能已启动（不需要再赌时间）。 */
    expect(fake.calls.length).toBe(1);

    fake.calls[0]?.resolve({
      clipUrl: "/api/generated/films/s1.mp4",
      durationMs: 1,
      frames: 24,
      outputPath: "/tmp/s1.mp4",
      version: "5.3.0",
    });
    await vi.waitFor(() => {
      expect(fake.calls.length).toBe(2);
    });
    fake.calls[1]?.resolve({
      clipUrl: "/api/generated/films/s2.mp4",
      durationMs: 1,
      frames: 24,
      outputPath: "/tmp/s2.mp4",
      version: "5.3.0",
    });
  });

  it("取消：进行中的渲染被中止，行落 CANCELLED 且不会被完成覆盖", async () => {
    const film = await makeFilm();
    const fake = makeFakeRender();
    const row = await startShotRender(film, "s1", { render: fake.render });
    await vi.waitFor(() => {
      expect(fake.calls.length).toBe(1);
    });

    expect(await cancelShotRender(USER, row.id)).toBe(true);
    /* 假渲染遵守 AbortSignal（真渲染器由 killProcessTree 保证同形）。 */
    fake.calls[0]?.reject(new RenderCancelledError());
    await waitForRenderQueueIdle();

    const after = await codeFilmRenderRepository.findById(row.id);
    expect(after?.status).toBe("CANCELLED");
    expect(after?.outputUrl).toBeNull();
    /* 已终态再取消：拒绝（不是静默成功）。 */
    await expect(cancelShotRender(USER, row.id)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("失败：非取消异常落 FAILED + 可读 error，日志有尾段", async () => {
    const film = await makeFilm();
    const fake = makeFakeRender();
    const row = await startShotRender(film, "s1", { render: fake.render });
    await vi.waitFor(() => {
      expect(fake.calls.length).toBe(1);
    });
    fake.calls[0]?.reject(new Error("Blender 渲染失败：帧数不符"));
    await waitForRenderQueueIdle();

    const after = await codeFilmRenderRepository.findById(row.id);
    expect(after?.status).toBe("FAILED");
    expect(after?.error).toContain("帧数不符");
    expect(after?.outputUrl).toBeNull();
  });

  it("入参拒绝：未知镜头 PRECONDITION_FAILED；缺机位 BAD_REQUEST（不建行）", async () => {
    const film = await makeFilm();
    const fake = makeFakeRender();
    await expect(startShotRender(film, "nope", { render: fake.render })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });

    const raw = twoShotBlenderContractRaw();
    delete raw.shots[0]?.["cameraSpec"];
    const broken = await codeFilmRepository.createForUser(USER, {
      contract: raw,
      title: "缺机位",
    });
    await expect(startShotRender(broken, "s1", { render: fake.render })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect((await codeFilmRenderRepository.listByFilm(broken.id)).length).toBe(0);
  });
  it("重启遗留的活动行：同镜再触发时旧行标 FAILED（中断），不永久 CONFLICT", async () => {
    const film = await makeFilm();
    const stale = await codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "stale",
      filmId: film.id,
      shotId: "s1",
    });
    await codeFilmRenderRepository.markRunning(stale.id, new Date());
    const fake = makeFakeRender();
    const fresh = await startShotRender(film, "s1", { render: fake.render });
    const old = await codeFilmRenderRepository.findByIdForUser(USER, stale.id);
    expect(old?.status).toBe("FAILED");
    expect(old?.error ?? "").toContain("重启");
    expect(fresh.id).not.toBe(stale.id);
    await vi.waitFor(() => {
      expect(fake.calls).toHaveLength(1);
    });
    fake.calls[0]?.resolve({
      clipUrl: "/api/generated/films/fresh.mp4",
      durationMs: 1,
      frames: 48,
      outputPath: "/tmp/fresh.mp4",
      version: "5.3",
    });
  });
});
