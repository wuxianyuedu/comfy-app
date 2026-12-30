/**
 * 工坊镜头媒体服务层：生图必须真的经 `workflow-run.server` 入队，
 * 任务表里要有一行；生视频走应用成片管线并记录 `film:<id>` 状态句柄。
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { shotSchema, type Shot } from "~/lib/workshop/types";
import { isRecord, isUnknownArray } from "~/lib/is-record";
import type { TestDb } from "../../../tests/helpers/test-db";

type FilmState = {
  film: null | { error?: null | string; id: string; status: string };
  shots: Array<{
    params?: unknown;
    progress: number;
    shotId: string;
    status: string;
    videoPath?: null | string;
  }>;
};

const { store, dbHolder, filmState } = vi.hoisted(
  (): {
    dbHolder: { db: null | TestDb };
    filmState: FilmState;
    store: Map<string, Record<string, unknown>>;
  } => ({
    store: new Map<string, Record<string, unknown>>(),
    dbHolder: { db: null },
    filmState: { film: null, shots: [] },
  }),
);

const {
  kickMock,
  createQueued,
  findProgress,
  wfStub,
  runRowMock,
  createFilmMock,
  startFilmMock,
  cancelFilmMock,
} = vi.hoisted(() => ({
  kickMock: vi.fn(),
  createQueued: vi.fn(),
  findProgress: vi.fn(),
  wfStub: { findByIdForUser: vi.fn() },
  runRowMock: vi.fn(),
  createFilmMock: vi.fn(),
  startFilmMock: vi.fn(),
  cancelFilmMock: vi.fn(),
}));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  dbHolder.db = createTestDb();
  return { db: dbHolder.db };
});
vi.mock("~/lib/comfyui/executor-continuation", () => ({
  announceToQueuedTasks: vi.fn(),
  kickQueue: kickMock,
  registerQueueAnnounce: vi.fn(),
  registerQueueKick: vi.fn(),
}));
vi.mock("~/lib/comfyui/workflow-detail", () => ({
  buildWorkflowDetailFull: vi.fn(() => Promise.resolve({ workflowIO: {} })),
}));
vi.mock("~/lib/workshop/mode-contract.server", () => ({
  loadModeContracts: vi.fn(() => Promise.resolve([])),
}));
vi.mock("~/lib/core/repository", () => ({
  workflowTemplateRepository: wfStub,
  taskRepository: { createQueued, findExecutionProgress: findProgress, findById: vi.fn() },
  filmRepository: {
    findById: vi.fn((id: string) =>
      Promise.resolve(filmState.film?.id === id ? filmState.film : null),
    ),
  },
  filmShotRepository: { listByFilm: vi.fn(() => Promise.resolve(filmState.shots)) },
}));
vi.mock("~/lib/core/repository-production", () => ({
  productionRepository: { getByProjectId: vi.fn(() => Promise.resolve({ userId: "u1" })) },
}));
vi.mock("~/server/workshop/production-bridge", () => ({
  readProductionRunRow: runRowMock,
}));
vi.mock("~/server/workshop/repository", () => ({
  getSession: vi.fn((id: string) =>
    Promise.resolve(store.has(id) ? structuredClone(store.get(id)) : null),
  ),
  updateState: vi.fn((id: string, state: Record<string, unknown>) => {
    store.set(id, structuredClone(state));
    return Promise.resolve();
  }),
}));
vi.mock("~/server/api/workshop-media-executor-review", () => ({
  writeBackImageToSession: vi.fn(),
}));
vi.mock("~/server/film/orchestrator", () => ({
  createFilmFromProject: createFilmMock,
  startFilm: startFilmMock,
  cancelFilm: cancelFilmMock,
}));

import { task } from "~/server/db/schema";
import {
  findFilmTaskStatus,
  getShotVideoStatus,
  resolveImageWorkflowId,
  submitShotImage,
  submitShotVideo,
} from "./shot-media.server";

const IO = {
  "1::widget::prompt": {
    direction: "input",
    kind: "widget",
    nodeId: "1",
    name: "prompt",
    type: "STRING",
    defaultValue: "",
  },
};

function testDb(): TestDb {
  if (!dbHolder.db) {
    throw new Error("测试库尚未初始化");
  }
  return dbHolder.db;
}

function textOf(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function firstShotOf(sessionId: string): Record<string, unknown> {
  const state = store.get(sessionId);
  const shots = state?.["shots"];
  if (!isUnknownArray(shots)) {
    return {};
  }
  const first = shots[0];
  return isRecord(first) ? first : {};
}

function seedState(shotOverrides: Partial<Shot> = {}): void {
  const shot = shotSchema.parse({
    id: "s1",
    index: 1,
    sceneId: "sc1",
    sceneHeading: "场景1",
    shotType: "medium",
    description: "女孩回眸",
    characterIds: [],
    prompt: "旧提示词",
    negativePrompt: "模糊",
    params: { seed: 77 },
    status: "idle",
    ...shotOverrides,
  });
  store.set("sess1", {
    idea: "",
    meta: {
      title: "测试",
      type: "short_video",
      tone: "",
      logline: "",
      scriptMarkdown: "",
      visualBible: "暖色胶片",
      negativeExtra: "文字水印",
    },
    scenes: [],
    characters: [],
    shots: [shot],
    stage: "storyboard",
    projectId: "proj1",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  filmState.film = null;
  filmState.shots = [];
  runRowMock.mockResolvedValue({
    run: {},
    workflowDefaults: { imageWorkflowId: "wf-image", videoWorkflowId: "wf-video" },
  });
  wfStub.findByIdForUser.mockResolvedValue({
    id: "wf-image",
    name: "库生图",
    taskType: "T2I",
    modes: "[]",
    defaultMode: null,
    rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
    workflowIO: IO,
    paramMap: { source: { "mode:T2I": { prompt: "1::widget::prompt" } } },
  });
  seedState();
});

describe("resolveImageWorkflowId", () => {
  it("显式入参优先；缺省回落到项目默认生图工作流", async () => {
    await expect(resolveImageWorkflowId("proj1", "wf-explicit")).resolves.toBe("wf-explicit");
    await expect(resolveImageWorkflowId("proj1")).resolves.toBe("wf-image");
  });
});

describe("submitShotImage（真实入队口）", () => {
  it("经 workflow-run.server 建任务，任务表里真的有一行且参数取共享计划", async () => {
    const db = testDb();
    let seq = 0;
    type QueuedInput = {
      projectId?: unknown;
      prompt?: unknown;
      type?: unknown;
      userId?: unknown;
      workflowName?: unknown;
    };
    createQueued.mockImplementation((input: QueuedInput) => {
      const id = `task-${++seq}`;
      const row: typeof task.$inferInsert = {
        userId: textOf(input.userId, ""),
        type: textOf(input.type, "image"),
        prompt: textOf(input.prompt, ""),
        params: {},
        workflowName: textOf(input.workflowName, "wf"),
        status: "QUEUED",
        projectId: typeof input.projectId === "string" ? input.projectId : null,
      };
      return db
        .insert(task)
        .values(row)
        .then(() => ({ id }));
    });
    findProgress.mockResolvedValue({
      status: "SUCCEEDED",
      resultImages: [{ mediaType: "image", localPath: "http://img/1.png" }],
    });

    const res = await submitShotImage({ sessionId: "sess1", shotId: "s1" });
    expect(res).toMatchObject({ status: "submitted", taskId: "task-1", seed: 77 });
    expect(res.promptDialect).toBe("natural");
    expect(kickMock).toHaveBeenCalledTimes(1);
    const rows = await db.select().from(task).where(eq(task.userId, "u1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe("u1");
    expect(rows[0]?.projectId).toBe("proj1");
    expect(rows[0]?.prompt).toContain("女孩回眸");
    expect(rows[0]?.prompt).toContain("暖色胶片");
    expect(rows[0]?.prompt).not.toContain("画幅 |");
    expect(rows[0]?.workflowName).toBe("库生图");
  });

  it("没有可用工作流时不入队，回可行动错误", async () => {
    wfStub.findByIdForUser.mockResolvedValue(null);
    const res = await submitShotImage({ sessionId: "sess1", shotId: "s1" });
    expect(res.status).toBe("failed");
    expect(createQueued).not.toHaveBeenCalled();
  });
});

describe("submitShotVideo / getShotVideoStatus（成片管线）", () => {
  it("走 createFilmFromProject + startFilm，镜头记 film:<id>，默认工作流传给成片层", async () => {
    createFilmMock.mockResolvedValue({ id: "film-1" });
    startFilmMock.mockResolvedValue({ warnings: ["参数未命中"] });
    const res = await submitShotVideo({
      sessionId: "sess1",
      shotId: "s1",
      prompt: "镜头推近",
      frames: 96,
    });
    expect(res).toMatchObject({
      status: "submitted",
      taskId: "film-1",
      pollWith: "workshop_poll_video",
      warnings: ["参数未命中"],
    });
    expect(createFilmMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        projectId: "proj1",
        shotIds: ["s1"],
        imageWorkflowId: "wf-image",
        videoWorkflowId: "wf-video",
        framesPerShot: 96,
      }),
    );
    expect(startFilmMock).toHaveBeenCalledWith("film-1", { skipCompose: true });
    const shotState = firstShotOf("sess1");
    expect(shotState["clipUrl"]).toBe("film:film-1");
    expect(shotState["clipStatus"]).toBe("running");
    expect(shotState["prompt"]).toBe("镜头推近");
  });

  it("镜头已有 film 句柄且未 force ⇒ 幂等返回原任务，不再建片", async () => {
    seedState({ clipUrl: "film:film-old", clipStatus: "running" });
    const res = await submitShotVideo({ sessionId: "sess1", shotId: "s1" });
    expect(res).toMatchObject({
      status: "submitted",
      taskId: "film-old",
      pollWith: "workshop_poll_video",
    });
    expect(createFilmMock).not.toHaveBeenCalled();
  });

  it("项目未配置视频工作流 ⇒ 直接回 failed 可行动错误，不建片不记 film 句柄", async () => {
    runRowMock.mockResolvedValueOnce({
      run: {},
      workflowDefaults: { imageWorkflowId: "wf-image", videoWorkflowId: "" },
    });
    const res = await submitShotVideo({ sessionId: "sess1", shotId: "s1" });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("缺少视频类工作流");
    expect(res.error).toContain("videoWorkflowId");
    expect(res.taskId).toBeUndefined();
    expect(createFilmMock).not.toHaveBeenCalled();
    expect(startFilmMock).not.toHaveBeenCalled();
    expect(firstShotOf("sess1")["clipUrl"]).toBeUndefined();
  });

  it("配置的视频工作流不存在或已停用 ⇒ 直接回 failed，不建片", async () => {
    wfStub.findByIdForUser.mockResolvedValueOnce(null);
    const res = await submitShotVideo({ sessionId: "sess1", shotId: "s1" });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("wf-video");
    expect(res.error).toContain("不存在、已停用或无权使用");
    expect(createFilmMock).not.toHaveBeenCalled();
  });

  it("useFirstFrame=true 但镜头没有首帧图 ⇒ 直接回 failed，不建片", async () => {
    const res = await submitShotVideo({
      sessionId: "sess1",
      shotId: "s1",
      useFirstFrame: true,
    });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("首帧图");
    expect(res.error).toContain("useFirstFrame");
    expect(createFilmMock).not.toHaveBeenCalled();
  });

  it("镜头无首帧图且未配置图类工作流 ⇒ 直接回 failed，不建片", async () => {
    runRowMock.mockResolvedValueOnce({
      run: {},
      workflowDefaults: { imageWorkflowId: "", videoWorkflowId: "wf-video" },
    });
    const res = await submitShotVideo({ sessionId: "sess1", shotId: "s1" });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("缺少首帧图");
    expect(res.error).toContain("imageWorkflowId");
    expect(createFilmMock).not.toHaveBeenCalled();
  });

  it("会话或镜头不存在 ⇒ 直接回 failed 可行动错误", async () => {
    const missingSession = await submitShotVideo({ sessionId: "nope", shotId: "s1" });
    expect(missingSession.status).toBe("failed");
    expect(missingSession.error).toContain("工坊会话不存在");
    const missingShot = await submitShotVideo({ sessionId: "sess1", shotId: "nope" });
    expect(missingShot.status).toBe("failed");
    expect(missingShot.error).toContain("镜头不存在");
    expect(createFilmMock).not.toHaveBeenCalled();
  });

  it("startFilm 未启动成片 ⇒ 回 failed 且不把镜头记成 submitted", async () => {
    createFilmMock.mockResolvedValue({ id: "film-x" });
    startFilmMock.mockResolvedValue(undefined);
    const res = await submitShotVideo({ sessionId: "sess1", shotId: "s1" });
    expect(res.status).toBe("failed");
    expect(res.error).toContain("成片管线未启动");
    expect(firstShotOf("sess1")["clipUrl"]).toBeUndefined();
  });

  it("成片状态 running → pending；成功读 filmShot.videoPath 并回写 clipUrl（不再回查外部通道）", async () => {
    seedState({ clipUrl: "film:film-1", clipStatus: "running" });
    filmState.film = { id: "film-1", status: "GENERATING" };
    filmState.shots = [{ shotId: "s1", status: "RUNNING", progress: 40 }];
    expect(await getShotVideoStatus({ sessionId: "sess1", shotId: "s1" })).toMatchObject({
      status: "running",
      pending: true,
      progress: 40,
    });

    filmState.shots = [
      { shotId: "s1", status: "SUCCEEDED", progress: 100, videoPath: "http://vid/1.mp4" },
    ];
    const done = await getShotVideoStatus({ sessionId: "sess1", shotId: "s1" });
    expect(done).toMatchObject({ status: "succeeded", pending: false, url: "http://vid/1.mp4" });
    const shotState = firstShotOf("sess1");
    expect(shotState["clipUrl"]).toBe("http://vid/1.mp4");
    expect(shotState["clipStatus"]).toBe("done");
  });

  it("任务状态面按成片 id / film: 前缀查询成片状态，不误报任务不存在", async () => {
    filmState.film = { id: "film-1", status: "GENERATING" };
    filmState.shots = [{ shotId: "s1", status: "RUNNING", progress: 40 }];
    const running = await findFilmTaskStatus("film-1");
    expect(running).toMatchObject({
      taskId: "film-1",
      status: "running",
      progress: 40,
      pollWith: "workshop_poll_video",
      nextPollSeconds: 5,
    });
    expect(running?.error).toBeUndefined();

    filmState.film = { id: "film-1", status: "COMPLETED" };
    filmState.shots = [
      {
        shotId: "s1",
        status: "SUCCEEDED",
        progress: 100,
        videoPath: "/api/generated/film-1.mp4",
      },
    ];
    expect(await findFilmTaskStatus("film:film-1")).toMatchObject({
      taskId: "film:film-1",
      status: "succeeded",
      videoUrl: "/api/generated/film-1.mp4",
      pollWith: "workshop_poll_video",
    });
    expect(await findFilmTaskStatus("task-none")).toBeUndefined();
  });
});
