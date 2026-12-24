// run.reviewShotVideo 端点：验入参校验与委派视觉评审执行器（落库由 review.test.ts / review-video.test.ts 覆盖）。
import { describe, expect, it, vi } from "vitest";

const { reviewShotVideo } = vi.hoisted(() => ({
  reviewShotVideo: vi.fn(() => ({
    pass: false,
    issues: ["角色漂移：发色与定妆照不一致"],
    suggestion: "按定妆照重出",
    scoredAt: "t-video",
    rubricVersion: "shotImage-anime-v1",
  })),
}));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/server/agent/review", () => ({
  autoselectShotImage: vi.fn(),
  regenerateShot: vi.fn(),
  reviewContent: vi.fn(),
  reviewScript: vi.fn(),
  reviewShotImage: vi.fn(),
  reviewShotVideo,
  reviseScript: vi.fn(),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { runRouter } from "./run";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(runRouter);
const caller = () => createCaller(makeCtx());

describe("run.reviewShotVideo", () => {
  it("委派视觉评审执行器并回显 verdict", async () => {
    const res = await caller().reviewShotVideo({ projectId: "proj_r", shotId: "s1" });
    expect(reviewShotVideo).toHaveBeenCalledWith("user-a", "proj_r", "s1");
    expect(res.verdict).toMatchObject({
      pass: false,
      issues: ["角色漂移：发色与定妆照不一致"],
      rubricVersion: "shotImage-anime-v1",
    });
  });

  it("缺 projectId 时拒绝（入参校验）", async () => {
    await expect(caller().reviewShotVideo({ projectId: "", shotId: "s1" })).rejects.toThrow();
  });
});
