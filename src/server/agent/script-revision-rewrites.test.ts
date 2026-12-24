/* sequential-await: 连续四轮改写必须按轮次顺序推进以复现旧上限截断问题 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown) => "# 改写"),
  completeLLMStructured: vi.fn(() =>
    Promise.resolve({ pass: false, issues: ["x"], suggestion: "y" }),
  ),
}));

vi.mock("~/lib/llm/server", () => ({
  getLLMConfig: vi.fn(() => ({})),
  getVisionLLMConfig: vi.fn(() => ({ model: "vision" })),
  completeLLMStructured,
  completeLLM,
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { productionRepository } from "~/lib/core/repository-production";
import { scriptRevisionRepository } from "~/lib/core/repository-script-revision";
import { normalizeScriptReviewState } from "~/lib/production/review-types";
import { reviewScript, reviseScript } from "~/server/agent/review";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_rewrite";

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("连续 AI 改写与剧本历史版本", () => {
  it("4 次改写后 4 条旧版都在（旧上限 3 不再截断），旧 JSON 槽位不再承接留档", async () => {
    await productionRepository.upsertForUser(USER, {
      id: PROJ,
      title: "夜班车",
      scriptMarkdown: "v0",
    });
    await reviewScript(USER, PROJ);
    for (let i = 1; i <= 4; i++) {
      completeLLM.mockResolvedValueOnce(`v${String(i)}`);
      await expect(reviseScript(USER, PROJ)).resolves.toBe(`v${String(i)}`);
    }
    const revisions = await scriptRevisionRepository.listForProject(USER, PROJ);
    expect(revisions).toHaveLength(4);
    expect(new Set(revisions.map((item) => item.markdown))).toEqual(
      new Set(["v0", "v1", "v2", "v3"]),
    );
    expect(revisions.every((item) => item.reason === "ai-revise")).toBe(true);
    const row = await productionRepository.getForUser(USER, PROJ);
    expect(row?.scriptMarkdown).toBe("v4");
    expect(normalizeScriptReviewState(row?.scriptReview).revisions).toEqual([]);
  });
});
