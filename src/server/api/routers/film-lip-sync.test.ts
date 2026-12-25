// film.lipSyncWorkflows 端点：回传工作流库筛出的口型候选（带 {{audio}} 的视频工作流）。
import { describe, expect, it, vi } from "vitest";

const { listOptions } = vi.hoisted(() => ({
  listOptions: vi.fn(() => Promise.resolve([{ id: "wf-lip", name: "口型工作流" }])),
}));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/server/film/film-lip-sync", () => ({
  listLipSyncWorkflowOptions: listOptions,
}));

import { createCallerFactory } from "~/server/api/trpc";
import { filmRouter } from "./film";
import { makeCtx } from "../../../../tests/helpers/trpc";

const caller = () => createCallerFactory(filmRouter)(makeCtx());

describe("film.lipSyncWorkflows", () => {
  it("返回当前用户的候选口型工作流", async () => {
    const res = await caller().lipSyncWorkflows();
    expect(listOptions).toHaveBeenCalledWith("user-a");
    expect(res).toEqual({ workflows: [{ id: "wf-lip", name: "口型工作流" }] });
  });
});
