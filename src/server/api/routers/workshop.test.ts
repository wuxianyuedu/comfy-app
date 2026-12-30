/**
 * workshop.router 用例：媒体相关 procedure 走应用侧执行器（MCP/UI 共用同一入口）。
 */
import { describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "~/lib/core/logger";

const renderShotImage = vi.fn(() =>
  Promise.resolve({
    imageUrl: "/api/generated/x.png",
    status: "succeeded" as const,
    taskId: "t1",
  }),
);
const renderShotVideo = vi.fn(() =>
  Promise.resolve({ status: "submitted" as const, taskId: "t2" }),
);
const getVideoStatus = vi.fn(() => Promise.resolve({ status: "running" as const, taskId: "t2" }));
const compose = vi.fn(() =>
  Promise.resolve({ status: "succeeded" as const, planPath: "/tmp/plan.json" }),
);
const submitShotImage = vi.fn(() =>
  Promise.resolve({ status: "submitted" as const, taskId: "t-img" }),
);
const submitCompose = vi.fn(() =>
  Promise.resolve({ status: "submitted" as const, taskId: "compose:s1" }),
);
const getTaskStatus = vi.fn(() =>
  Promise.resolve({ taskId: "t-img", status: "running" as const, progress: 40 }),
);
const getQueue = vi.fn(() =>
  Promise.resolve({
    activeCount: 0,
    generatedAt: "2026-01-01T00:00:00.000Z",
    items: [],
    queuedCount: 0,
    runningCount: 0,
    tasks: [],
  }),
);
const startRun = vi.fn(() =>
  Promise.resolve({ engineKick: "kicked" as const, projectId: "p1", wrote: true }),
);
const reviewScript = vi.fn(() => Promise.resolve({ verdict: { pass: true }, history: [] }));
const reviseScript = vi.fn(() => Promise.resolve({ markdown: "# revised" }));
const listScriptRevisions = vi.fn(() => Promise.resolve({ versions: [] }));
const restoreScriptRevision = vi.fn(() =>
  Promise.resolve({ undoRevisionId: "rev2", markdown: "# old", restoredId: "rev1" }),
);
const reviewShot = vi.fn(() => Promise.resolve({ verdict: { pass: true } }));
const reviewShotImageReview = vi.fn(() => Promise.resolve({ verdict: { pass: true } }));
const reviewCharacter = vi.fn(() => Promise.resolve({ verdict: { pass: true } }));
const autoselectShot = vi.fn(() =>
  Promise.resolve({ winnerTaskId: "t2", winnerImageUrl: "http://img", candidates: [] }),
);
const regenerateShot = vi.fn(() => Promise.resolve({ ok: true }));
const listVoices = vi.fn(() =>
  Promise.resolve({
    characters: [],
    voices: [],
    ttsWorkflows: [],
    bgmTracks: [],
  }),
);
const synthesizeShotAudio = vi.fn(() =>
  Promise.resolve({ status: "submitted" as const, taskId: "tts-1", shotId: "shot-1" }),
);
const uploadShotAudio = vi.fn(() =>
  Promise.resolve({
    status: "succeeded" as const,
    audioUrl: "/api/generated/audio/workshop/s1/shot-1.mp3",
    shotId: "shot-1",
  }),
);
const listSeries = vi.fn(() => Promise.resolve([]));
const createSeries = vi.fn(() => Promise.resolve({ id: "series-1" }));
const listEpisodes = vi.fn(() => Promise.resolve([]));
const createEpisode = vi.fn(() => Promise.resolve({ id: "episode-1" }));
const listSeriesAssets = vi.fn(() => Promise.resolve([]));
const createSeriesAsset = vi.fn(() => Promise.resolve({ id: "asset-1" }));
const linkSeriesAsset = vi.fn(() => Promise.resolve({ ok: true }));
const unlinkSeriesAsset = vi.fn(() => Promise.resolve({ ok: true }));
const promoteCharacterToSeries = vi.fn(() => Promise.resolve({ created: 0 }));
const listAssets = vi.fn(() => Promise.resolve({ rows: [], total: 0 }));
const addToAssetLibrary = vi.fn(() => Promise.resolve({ id: "lib-1" }));
const listWorkflows = vi.fn(() => Promise.resolve({ kind: "image", workflows: [] }));
const listSkills = vi.fn(() => Promise.resolve({ skills: [] }));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({ auth: { api: { getSession: vi.fn(() => null) } } }));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/server/api/workshop-media-executor", () => ({
  createAppMediaExecutor: () => ({
    renderShotImage,
    renderShotVideo,
    getVideoStatus,
    compose,
    submitShotImage,
    submitCompose,
    getTaskStatus,
    getQueue,
    startRun,
    reviewScript,
    reviseScript,
    listScriptRevisions,
    restoreScriptRevision,
    reviewShot,
    reviewShotImageReview,
    reviewCharacter,
    autoselectShot,
    regenerateShot,
    listVoices,
    synthesizeShotAudio,
    uploadShotAudio,
    listSeries,
    createSeries,
    listEpisodes,
    createEpisode,
    listSeriesAssets,
    createSeriesAsset,
    linkSeriesAsset,
    unlinkSeriesAsset,
    promoteCharacterToSeries,
    listAssets,
    addToAssetLibrary,
    listWorkflows,
    listSkills,
  }),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { workshopRouter } from "~/server/api/routers/workshop";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workshopRouter);
const caller = () => createCaller(makeCtx());

describe("workshop router media procedures", () => {
  it("renderShotImage delegates to app media executor", async () => {
    const res = await caller().renderShotImage({ sessionId: "s1", shotId: "shot-1", prompt: "p" });
    expect(res.taskId).toBe("t1");
    expect(renderShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s1", shotId: "shot-1", prompt: "p" }),
    );
  });

  it("renderShotVideo delegates to app media executor", async () => {
    const res = await caller().renderShotVideo({ sessionId: "s1", shotId: "shot-1" });
    expect(res.taskId).toBe("t2");
    expect(renderShotVideo).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s1", shotId: "shot-1" }),
    );
  });

  it("getVideoStatus delegates to app media executor", async () => {
    const res = await caller().getVideoStatus({ sessionId: "s1", shotId: "shot-1" });
    expect(res.status).toBe("running");
    expect(getVideoStatus).toHaveBeenCalledWith({ sessionId: "s1", shotId: "shot-1" });
  });

  it("composeFinal delegates to app media executor", async () => {
    const res = await caller().composeFinal({ sessionId: "s1", render: false });
    expect(res.status).toBe("succeeded");
    expect(compose).toHaveBeenCalledWith({ sessionId: "s1", render: false, title: undefined });
  });

  it("submitShotImage delegates to app media executor（提交即回，ISSUE 7032）", async () => {
    const res = await caller().submitShotImage({ sessionId: "s1", shotId: "shot-1" });
    expect(res.status).toBe("submitted");
    expect(res.taskId).toBe("t-img");
    expect(submitShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "s1", shotId: "shot-1" }),
    );
  });

  it("submitCompose delegates to app media executor（合成后台跑，ISSUE 7032）", async () => {
    const res = await caller().submitCompose({ sessionId: "s1", render: true });
    expect(res.status).toBe("submitted");
    expect(res.taskId).toBe("compose:s1");
    expect(submitCompose).toHaveBeenCalledWith({ sessionId: "s1", render: true });
  });

  it("getTaskStatus delegates to app media executor（progress 透传）", async () => {
    const res = await caller().getTaskStatus({ taskId: "t-img" });
    expect(res.status).toBe("running");
    expect(res.progress).toBe(40);
    expect(getTaskStatus).toHaveBeenCalledWith("t-img");
  });

  it("getQueue delegates to app media executor（共享队列读数）", async () => {
    const res = await caller().getQueue({ sessionId: "s1" });
    expect(res.activeCount).toBe(0);
    expect(getQueue).toHaveBeenCalledWith({ sessionId: "s1" });
  });

  it("startRun delegates to app media executor（含 skill / 画幅预算等新字段）", async () => {
    const res = await caller().startRun({
      sessionId: "s1",
      approvalMode: "auto",
      autoReview: true,
      goal: "跑到分镜",
      relay: "off",
      skillSlug: "anime-cel-tv",
      budgetCap: 10,
      unitPrices: { apiPerCall: 0.2 },
    });
    expect(res.engineKick).toBe("kicked");
    expect(startRun).toHaveBeenCalledWith({
      sessionId: "s1",
      approvalMode: "auto",
      autoReview: true,
      goal: "跑到分镜",
      relay: "off",
      skillSlug: "anime-cel-tv",
      budgetCap: 10,
      unitPrices: { apiPerCall: 0.2 },
    });
  });

  it("reviewScript delegates to app media executor", async () => {
    const res = await caller().reviewScript({ sessionId: "s1" });
    expect(reviewScript).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(res).toEqual({ verdict: { pass: true }, history: [] });
  });

  it("listScriptRevisions / restoreScriptRevision delegate to app media executor", async () => {
    const listed = await caller().scriptRevisions({ sessionId: "s1" });
    expect(listScriptRevisions).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(listed).toEqual({ versions: [] });

    const restored = await caller().restoreScriptRevision({
      sessionId: "s1",
      revisionId: "rev1",
    });
    expect(restoreScriptRevision).toHaveBeenCalledWith({
      sessionId: "s1",
      revisionId: "rev1",
    });
    expect(restored).toEqual({
      undoRevisionId: "rev2",
      markdown: "# old",
      restoredId: "rev1",
    });
  });

  it("reviseScript delegates to app media executor", async () => {
    const res = await caller().reviseScript({ sessionId: "s1" });
    expect(reviseScript).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(res).toEqual({ markdown: "# revised" });
  });

  it("reviewShot delegates to app media executor", async () => {
    const res = await caller().reviewShot({ sessionId: "s1", shotId: "shot-1" });
    expect(reviewShot).toHaveBeenCalledWith({ sessionId: "s1", shotId: "shot-1" });
    expect(res).toEqual({ verdict: { pass: true } });
  });

  it("reviewShotImage delegates to app media executor", async () => {
    const res = await caller().reviewShotImage({ sessionId: "s1", shotId: "shot-1" });
    expect(reviewShotImageReview).toHaveBeenCalledWith({ sessionId: "s1", shotId: "shot-1" });
    expect(res).toEqual({ verdict: { pass: true } });
  });

  it("reviewCharacter delegates to app media executor", async () => {
    const res = await caller().reviewCharacter({ sessionId: "s1", characterId: "c1" });
    expect(reviewCharacter).toHaveBeenCalledWith({ sessionId: "s1", characterId: "c1" });
    expect(res).toEqual({ verdict: { pass: true } });
  });

  it("autoselectShot delegates to app media executor", async () => {
    const res = await caller().autoselectShot({
      sessionId: "s1",
      shotId: "shot-1",
      taskIds: ["t1", "t2"],
    });
    expect(autoselectShot).toHaveBeenCalledWith({
      sessionId: "s1",
      shotId: "shot-1",
      taskIds: ["t1", "t2"],
    });
    expect(res).toMatchObject({ winnerTaskId: "t2" });
  });

  it("regenerateShot delegates to app media executor", async () => {
    const res = await caller().regenerateShot({
      sessionId: "s1",
      shotId: "shot-1",
      mode: "reprompt",
      newPrompt: "更亮",
    });
    expect(regenerateShot).toHaveBeenCalledWith({
      sessionId: "s1",
      shotId: "shot-1",
      mode: "reprompt",
      newPrompt: "更亮",
    });
    expect(res).toEqual({ ok: true });
  });

  it("listVoices delegates to app media executor", async () => {
    const res = await caller().listVoices({ sessionId: "s1" });
    expect(res.ttsWorkflows).toEqual([]);
    expect(listVoices).toHaveBeenCalledWith({ sessionId: "s1" });
  });

  it("synthesizeShotAudio delegates to app media executor", async () => {
    const input = { sessionId: "s1", shotId: "shot-1", text: "你好", voiceId: "v1" };
    const res = await caller().synthesizeShotAudio(input);
    expect(res.status).toBe("submitted");
    expect(res.taskId).toBe("tts-1");
    expect(synthesizeShotAudio).toHaveBeenCalledWith(input);
  });

  it("uploadShotAudio delegates to app media executor", async () => {
    const input = {
      sessionId: "s1",
      shotId: "shot-1",
      dataUrl: "data:audio/mpeg;base64,AA==",
    };
    const res = await caller().uploadShotAudio(input);
    expect(res.status).toBe("succeeded");
    expect(uploadShotAudio).toHaveBeenCalledWith(input);
  });

  it("catalog procedures delegate to app media executor", async () => {
    const c = caller();
    await c.listSeries({});
    await c.createSeries({ title: "系列" });
    await c.listEpisodes({ seriesId: "series-1" });
    await c.createEpisode({ seriesId: "series-1", title: "第一集" });
    await c.listSeriesAssets({ seriesId: "series-1" });
    await c.createSeriesAsset({ seriesId: "series-1", kind: "style", name: "视觉圣经" });
    await c.linkSeriesAsset({ assetId: "asset-1", episodeId: "episode-1" });
    await c.unlinkSeriesAsset({ assetId: "asset-1", episodeId: "episode-1" });
    await c.promoteCharacterToSeries({ sessionId: "s1" });
    await c.listAssets({ sessionId: "s1" });
    await c.addToAssetLibrary({ sessionId: "s1", shotId: "shot-1" });
    await c.listWorkflows({ kind: "image" });
    await c.listSkills({});
    expect(listSeries).toHaveBeenCalledWith({});
    expect(createSeries).toHaveBeenCalledWith({ title: "系列" });
    expect(listWorkflows).toHaveBeenCalledWith({ kind: "image" });
    expect(listSkills).toHaveBeenCalledWith({});
    expect(listEpisodes).toHaveBeenCalledWith({ seriesId: "series-1" });
    expect(createEpisode).toHaveBeenCalledWith({ seriesId: "series-1", title: "第一集" });
    expect(listSeriesAssets).toHaveBeenCalledWith({ seriesId: "series-1" });
    expect(createSeriesAsset).toHaveBeenCalledWith({
      seriesId: "series-1",
      kind: "style",
      name: "视觉圣经",
    });
    expect(linkSeriesAsset).toHaveBeenCalledWith({ assetId: "asset-1", episodeId: "episode-1" });
    expect(unlinkSeriesAsset).toHaveBeenCalledWith({ assetId: "asset-1", episodeId: "episode-1" });
    expect(promoteCharacterToSeries).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(listAssets).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(addToAssetLibrary).toHaveBeenCalledWith({ sessionId: "s1", shotId: "shot-1" });
  });
});
