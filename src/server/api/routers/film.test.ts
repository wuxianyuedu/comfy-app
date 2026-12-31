/* sequential-await: 夹具逐镜按顺序写回状态，保持镜头顺序稳定 */
/**
 * film.router 闸门用例（⑨ 第二刀）：归属看似齐（四个取片口走 `findByIdForUser`），但「查不到」写裸 `Error` ——
 * tRPC 归成 500，越权与不存在不同形（台账 A2/A3/A12），正常业务分支污染错误率与 Sentry；用例按应有契约写。
 * 拒绝必须先于副作用：`start`/`compose`/`cancel` 起任务、烧 ffmpeg、改库，断言编排一次未被调用。mock：db（内存库 + 真 Drizzle，按 userId 过滤）、better-auth、logger、编排记账替身。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { orchestrator, composeFilm, composeFilmSubtitles, ffmpegAvailable } = vi.hoisted(() => ({
  orchestrator: {
    createFilm: vi.fn((_args: Record<string, unknown>) => ({
      id: "film-new",
      shots: [],
    })),
    createFilmFromProject: vi.fn((_args: Record<string, unknown>) => ({
      id: "film-from-proj",
      shots: [],
    })),
    startFilm: vi.fn((_id: string) => undefined),
  },
  composeFilm: vi.fn((_id: string, _options?: unknown) => undefined),
  composeFilmSubtitles: vi.fn((_id: string) =>
    Promise.resolve({ audit: null, status: "done" as const }),
  ),
  ffmpegAvailable: vi.fn(() => true),
}));

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);
vi.mock("~/server/film/orchestrator", () => ({
  createFilm: orchestrator.createFilm,
  createFilmFromProject: orchestrator.createFilmFromProject,
  startFilm: orchestrator.startFilm,
}));
vi.mock("~/server/film/compose-film", () => ({
  composeFilm,
  isFFmpegAvailable: ffmpegAvailable,
}));
vi.mock("~/server/film/compose-subtitles-reburn", () => ({ composeFilmSubtitles }));

import { createCallerFactory } from "~/server/api/trpc";
import { FILM_COMPOSE_SIZE } from "~/lib/film/film-size";
import { readClipDecision } from "~/lib/film/clip-approval";
import { filmRouter } from "~/server/api/routers/film";
import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun } from "~/lib/production/run-types";
import {
  getTestDb,
  seedFilm,
  seedProduction,
  seedProject,
  seedUser,
  type TestDb,
} from "../../../../tests/helpers/test-db";
import { makeCtx, trpcErrorCode as codeOf } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(filmRouter);
const tdb: TestDb = getTestDb();
const caller = () => createCaller(makeCtx());

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
  seedFilm(tdb, { id: "film-a", userId: "user-a", title: "我的成片" });
  seedFilm(tdb, { id: "film-b", userId: "user-b", title: "别人的成片" });
});

describe("film.list —— 读侧归属", () => {
  it("只返回自己的成片，并带上 ffmpeg 可用性", async () => {
    const res = await caller().list();
    expect(res.films.map((f) => f.id)).toEqual(["film-a"]);
    expect(res.ffmpegAvailable).toBe(true);
  });
});

describe("film.detail —— 别人的 id 与不存在同形", () => {
  it("自己的成片 → 连镜头一起返回", async () => {
    const res = await caller().detail({ id: "film-a" });
    expect(res.film.id).toBe("film-a");
  });

  it("别人的成片 → NOT_FOUND（不是 500，也不透露「这行存在」）", async () => {
    await expect(caller().detail({ id: "film-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("不存在的 id → 与越权同一个码、同一句话", async () => {
    const foreign = await codeOf(caller().detail({ id: "film-b" }));
    const missing = await codeOf(caller().detail({ id: "没有这张片" }));
    expect(foreign).toBe(missing);
  });
});

describe("film.cancel / start / compose —— 拒绝必须发生在副作用之前", () => {
  it("别人的成片：markCancelled 与编排层一次都没被调用", async () => {
    const mark = vi.spyOn(filmRepository, "markCancelled");
    const res = codeOf(caller().cancel({ id: "film-b" }));
    expect(await res).toBe("NOT_FOUND");
    expect(mark).not.toHaveBeenCalled();
    mark.mockRestore();
  });

  it("自己的成片：取消真的落到仓储", async () => {
    const mark = vi.spyOn(filmRepository, "markCancelled").mockResolvedValue(undefined);
    await expect(caller().cancel({ id: "film-a" })).resolves.toEqual({
      ok: true,
    });
    expect(mark).toHaveBeenCalledWith("film-a");
    mark.mockRestore();
  });

  it("别人的成片：不启动编排（不烧 GPU、不改状态）", async () => {
    expect(await codeOf(caller().start({ id: "film-b" }))).toBe("NOT_FOUND");
    expect(orchestrator.startFilm).not.toHaveBeenCalled();
  });

  it("自己的成片：按 id 交给编排层（路由不自己拼参数）", async () => {
    await caller().start({ id: "film-a" });
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-a");
  });

  it("别人的成片：不合成（ffmpeg 一次都不碰）", async () => {
    expect(await codeOf(caller().compose({ id: "film-b" }))).toBe("NOT_FOUND");
    expect(composeFilm).not.toHaveBeenCalled();
  });

  it("自己的成片（FAILED）：合成编排被调用一次（FAILED 是唯一放行态，#4251 恢复出口）", async () => {
    seedFilm(tdb, { id: "film-failed", userId: "user-a", status: "FAILED" });
    await caller().compose({ id: "film-failed" });
    expect(composeFilm).toHaveBeenCalledTimes(1);
    expect(composeFilm).toHaveBeenCalledWith("film-failed");
  });

  it("compose 支持显式审片档与运动插帧选项", async () => {
    seedFilm(tdb, { id: "film-failed-opt", userId: "user-a", status: "FAILED" });
    await caller().compose({
      id: "film-failed-opt",
      encodeProfile: "review",
      interpolate: true,
    });
    expect(composeFilm).toHaveBeenCalledWith("film-failed-opt", {
      encodeProfile: "review",
      interpolate: true,
    });
  });

  it("不可合成的状态入口即拒、不碰编排（#4736）：PARSING/GENERATING/COMPOSING/DONE/CANCELLED", async () => {
    const statuses = ["PARSING", "GENERATING", "COMPOSING", "DONE", "CANCELLED"];
    for (const status of statuses) {
      seedFilm(tdb, { id: `film-st-${status}`, userId: "user-a", status });
    }
    const codes = await Promise.all(
      statuses.map(async (status) => ({
        status,
        code: await codeOf(caller().compose({ id: `film-st-${status}` })),
      })),
    );
    for (const { status, code } of codes) {
      expect(code, `status=${status} 应给可行动错误而非 ok:true`).toBe("PRECONDITION_FAILED");
    }
    expect(composeFilm).not.toHaveBeenCalled();
  });
});

describe("film.create / createFromProject —— 上下文只能来自会话", () => {
  it("建片把会话里的 userId 传给编排层（不能以自己的身份建到别人名下）", async () => {
    await caller().create({
      title: "新片",
      script: "一段剧本",
      type: "short_video",
    });
    expect(orchestrator.createFilm).toHaveBeenCalledTimes(1);
    expect(orchestrator.createFilm.mock.calls[0]?.[0]).toMatchObject({
      userId: "user-a",
      title: "新片",
    });
  });

  it("没给画幅时透传 `FILM_COMPOSE_SIZE` 那份常量，不在路由里硬编码尺寸", async () => {
    await caller().create({ title: "T", script: "S", type: "short_video" });
    expect(orchestrator.createFilm.mock.calls[0]?.[0]?.["size"]).toBe(FILM_COMPOSE_SIZE);
  });

  it("从项目建片同样只传会话用户；项目归属判定在编排层（orchestrator.test.ts 已判）", async () => {
    seedProject(tdb, { id: "proj-a", userId: "user-a", name: "我的画布" });
    await caller().createFromProject({ projectId: "proj-a" });
    expect(orchestrator.createFilmFromProject.mock.calls[0]?.[0]).toMatchObject({
      userId: "user-a",
      projectId: "proj-a",
    });
  });

  it("标题超 200 字 / 空剧本 → BAD_REQUEST（不落到编排层）", async () => {
    expect(
      await codeOf(
        caller().create({
          title: "x".repeat(201),
          script: "S",
          type: "short_video",
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(await codeOf(caller().create({ title: "T", script: "", type: "short_video" }))).toBe(
      "BAD_REQUEST",
    );
    expect(orchestrator.createFilm).not.toHaveBeenCalled();
  });

  it("bgmName 带路径分隔符或 . / .. → BAD_REQUEST，编排一次都不碰（#4738）", async () => {
    const badNames = ["../../x.mp3", "a/b.mp3", String.raw`a\b.mp3`, "..", "."];
    const codes = await Promise.all(
      badNames.map(async (bad) => ({
        bad,
        code: await codeOf(
          caller().create({ title: "T", script: "S", type: "short_video", bgmName: bad }),
        ),
      })),
    );
    for (const { bad, code } of codes) {
      expect(code, `bgmName=${bad} 应在入口被拒`).toBe("BAD_REQUEST");
    }
    expect(orchestrator.createFilm).not.toHaveBeenCalled();
    /* 合法名（上传口生成的形状，含 CJK 展示名）照常放行。 */
    await caller().create({
      title: "T",
      script: "S",
      type: "short_video",
      bgmName: "bgm-1_雨声.mp3",
    });
    expect(orchestrator.createFilm).toHaveBeenCalledTimes(1);
  });
});

describe("film.subtitleSrt（ISSUE #5210）", () => {
  it("成片不属于当前用户 → NOT_FOUND，与四个取片口同契约", async () => {
    expect(await codeOf(caller().subtitleSrt({ id: "film-missing" }))).toBe("NOT_FOUND");
  });
});

describe("film.subtitles / saveSubtitles / composeSubtitles", () => {
  it("subtitles：按镜头台词生成一句一条，不回退标题或提示词", async () => {
    await filmShotRepository.createMany("film-a", [
      {
        heading: "场景一",
        order: 0,
        params: { dialogue: "第一句。第二句。", duration: 4 },
        prompt: "PROMPT_SHOULD_NOT_APPEAR",
      },
    ]);
    const shots = await filmShotRepository.listByFilm("film-a");
    await filmShotRepository.updateFromTask(shots[0]!.id, {
      duration: 4,
      progress: 100,
      status: "SUCCEEDED",
    });
    const res = await caller().subtitles({ id: "film-a" });
    expect(res.items.map((item) => item.text)).toEqual(["第一句。", "第二句。"]);
    expect(res.items[0]?.start).toBe(0);
    expect(res.items[1]?.end).toBeCloseTo(4, 3);
    expect(JSON.stringify(res.items)).not.toContain("场景一");
    expect(JSON.stringify(res.items)).not.toContain("PROMPT_SHOULD_NOT_APPEAR");
    expect(res.saved).toBe(false);
  });

  it("saveSubtitles：保存后可读回，重叠 / 空文本 / 越权都按契约拒绝", async () => {
    await expect(
      caller().saveSubtitles({
        id: "film-a",
        items: [
          { end: 2, start: 0, text: "第一条" },
          { end: 4, start: 1.5, text: "重叠" },
        ],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller().saveSubtitles({ id: "film-a", items: [], styleId: "anime-yellow" }),
    ).resolves.toMatchObject({ ok: true, styleId: "anime-yellow" });

    const saved = await caller().saveSubtitles({
      id: "film-a",
      items: [
        { end: 2.2, start: 0.2, text: " 改后的台词 " },
        { end: 4, start: 2.5, text: "第二条" },
      ],
      styleId: "anime-yellow",
    });
    expect(saved.items).toEqual([
      { end: 2.2, start: 0.2, text: "改后的台词" },
      { end: 4, start: 2.5, text: "第二条" },
    ]);
    const read = await caller().subtitles({ id: "film-a" });
    expect(read).toMatchObject({
      saved: true,
      styleId: "anime-yellow",
      items: [
        { end: 2.2, start: 0.2, text: "改后的台词" },
        { end: 4, start: 2.5, text: "第二条" },
      ],
    });
    await expect(caller().saveSubtitles({ id: "film-b", items: [] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("composeSubtitles：越权 / 状态不允许时先拒，且不触发重烧", async () => {
    await expect(codeOf(caller().composeSubtitles({ id: "film-b" }))).resolves.toBe("NOT_FOUND");
    await expect(codeOf(caller().composeSubtitles({ id: "film-a" }))).resolves.toBe(
      "PRECONDITION_FAILED",
    );
    expect(composeFilmSubtitles).not.toHaveBeenCalled();

    seedFilm(tdb, { id: "film-done", status: "DONE", userId: "user-a" });
    await expect(caller().composeSubtitles({ id: "film-done" })).resolves.toEqual({
      ok: true,
      error: null,
    });
    expect(composeFilmSubtitles).toHaveBeenCalledWith("film-done");
  });
});

describe("film.create / createFromProject · BGM 曲库参数", () => {
  it("选曲 + 音量 / 淡入淡出 / 循环透传给编排层；越界音量入口拒绝", async () => {
    await caller().create({
      title: "T",
      script: "S",
      type: "short_video",
      bgmName: "preset:dusk",
      bgmVolume: 0.6,
      bgmFadeIn: 1.5,
      bgmFadeOut: 2,
      bgmLoop: false,
    });
    expect(orchestrator.createFilm).toHaveBeenCalledWith(
      expect.objectContaining({
        bgmName: "preset:dusk",
        bgmVolume: 0.6,
        bgmFadeIn: 1.5,
        bgmFadeOut: 2,
        bgmLoop: false,
      }),
    );
    await expect(
      codeOf(
        caller().create({
          title: "T",
          script: "S",
          type: "short_video",
          bgmVolume: 9,
        }),
      ),
    ).resolves.toBe("BAD_REQUEST");
    expect(orchestrator.createFilm).toHaveBeenCalledTimes(1);

    await caller().createFromProject({
      projectId: "proj_1",
      bgmName: "preset:night",
      bgmVolume: 0.4,
      bgmLoop: true,
    });
    expect(orchestrator.createFilmFromProject).toHaveBeenCalledWith(
      expect.objectContaining({
        bgmName: "preset:night",
        bgmVolume: 0.4,
        bgmLoop: true,
      }),
    );
  });

  describe("film.create / createFromProject · 口型工作流配置", () => {
    it("lipSyncWorkflowId 透传给编排层（两条建片入口）", async () => {
      await caller().create({
        title: "T",
        script: "S",
        type: "short_video",
        lipSyncWorkflowId: "wf-lip",
      });
      expect(orchestrator.createFilm.mock.calls[0]?.[0]).toMatchObject({
        lipSyncWorkflowId: "wf-lip",
      });
      await caller().createFromProject({ projectId: "proj_lip", lipSyncWorkflowId: "wf-lip-2" });
      expect(orchestrator.createFilmFromProject.mock.calls[0]?.[0]).toMatchObject({
        lipSyncWorkflowId: "wf-lip-2",
      });
    });
  });
});

describe("film 片段级审批", () => {
  async function seedClipFilm(id: string, projectId: string) {
    seedFilm(tdb, { id, userId: "user-a", projectId, status: "DONE" });
    seedProduction(tdb, { id: projectId, userId: "user-a" });
    await filmShotRepository.createMany(id, [
      { order: 0, params: {}, prompt: "p1", shotId: "s1" },
      { order: 1, params: {}, prompt: "p2", shotId: "s2" },
      { order: 2, params: {}, prompt: "p3", shotId: "s3" },
    ]);
    const shots = await filmShotRepository.listByFilm(id);
    for (const shot of shots) {
      await filmShotRepository.updateFromTask(shot.id, {
        duration: 3,
        progress: 100,
        status: "SUCCEEDED",
        videoPath: `/clips/${shot.id}.mp4`,
      });
    }
    return shots;
  }

  it("setClipDecision 写回成片镜头，并同步项目 run 的片段决定", async () => {
    const shots = await seedClipFilm("film-clip", "proj-clip");
    await caller().setClipDecision({
      id: "film-clip",
      shotId: shots[1]!.id,
      decision: "rejected",
      reason: "手部变形",
    });
    const after = await filmShotRepository.listByFilm("film-clip");
    expect(readClipDecision(after[1]!.params)).toEqual({
      decision: "rejected",
      reason: "手部变形",
    });
    const row = await productionRepository.getForUser("user-a", "proj-clip");
    expect(normalizeProductionRun(row?.run).clipDecisions["s2"]).toEqual({
      decision: "rejected",
      reason: "手部变形",
    });
  });

  it("retakeRejected 只重置被驳回的那一镜，其余镜头保留并重新起片", async () => {
    const shots = await seedClipFilm("film-retake", "proj-retake");
    await caller().setClipDecision({
      id: "film-retake",
      shotId: shots[1]!.id,
      decision: "rejected",
      reason: "手部变形",
    });
    await caller().setClipDecision({
      id: "film-retake",
      shotId: shots[0]!.id,
      decision: "approved",
    });

    const res = await caller().retakeRejected({ id: "film-retake", shotId: shots[1]!.id });

    expect(res).toEqual({ ok: true, retaken: 1 });
    const after = await filmShotRepository.listByFilm("film-retake");
    expect(after.map((shot) => shot.status)).toEqual(["SUCCEEDED", "IDLE", "SUCCEEDED"]);
    expect(readClipDecision(after[1]!.params).decision).toBe("pending");
    expect(readClipDecision(after[0]!.params).decision).toBe("approved");
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-retake");
  });

  it("越权 / 非驳回镜头 / 别人的影片都拒绝且不起片", async () => {
    const shots = await seedClipFilm("film-guard", "proj-guard");
    await expect(
      codeOf(caller().setClipDecision({ id: "film-b", shotId: "x", decision: "approved" })),
    ).resolves.toBe("NOT_FOUND");
    await expect(
      codeOf(caller().retakeRejected({ id: "film-guard", shotId: shots[0]!.id })),
    ).resolves.toBe("PRECONDITION_FAILED");
    expect(orchestrator.startFilm).not.toHaveBeenCalledWith("film-guard");
  });
});
