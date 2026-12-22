/**
 * workshop.router 用例：媒体相关 procedure 走应用侧执行器（MCP/UI 共用同一入口）。
 */
import { describe, expect, it, vi } from "vitest";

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
const startRun = vi.fn(() =>
  Promise.resolve({ engineKick: "kicked" as const, projectId: "p1", wrote: true }),
);

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({ auth: { api: { getSession: vi.fn(() => null) } } }));
vi.mock("~/lib/core/logger", () => ({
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
    startRun,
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

  it("startRun delegates to app media executor", async () => {
    const res = await caller().startRun({
      sessionId: "s1",
      approvalMode: "auto",
      autoReview: true,
      goal: "跑到分镜",
    });
    expect(res.engineKick).toBe("kicked");
    expect(startRun).toHaveBeenCalledWith({
      sessionId: "s1",
      approvalMode: "auto",
      autoReview: true,
      goal: "跑到分镜",
    });
  });
});
