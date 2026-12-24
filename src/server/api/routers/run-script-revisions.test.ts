import { describe, expect, it, vi } from "vitest";

const scriptRevisionService = vi.hoisted(() => ({
  listScriptRevisions: vi.fn(() => ({ versions: [] })),
  restoreScriptRevision: vi.fn(() => ({
    undoRevisionId: null,
    markdown: "# 旧版剧本",
    restoredId: "rev_1",
  })),
}));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/server/agent/script-revisions", () => scriptRevisionService);

import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";
import { runScriptRevisionProcedures } from "./run-script-revisions";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(createTRPCRouter(runScriptRevisionProcedures));

describe("run 剧本历史版本端点", () => {
  it("scriptRevisions / restoreScriptRevision 委派历史版本服务", async () => {
    const caller = createCaller(makeCtx());
    const listed = await caller.scriptRevisions({ projectId: "proj_r" });
    expect(scriptRevisionService.listScriptRevisions).toHaveBeenCalledWith("user-a", "proj_r");
    expect(listed).toEqual({ versions: [] });

    const restored = await caller.restoreScriptRevision({
      projectId: "proj_r",
      revisionId: "rev_1",
    });
    expect(scriptRevisionService.restoreScriptRevision).toHaveBeenCalledWith(
      "user-a",
      "proj_r",
      "rev_1",
    );
    expect(restored).toMatchObject({ markdown: "# 旧版剧本", restoredId: "rev_1" });
  });
});
