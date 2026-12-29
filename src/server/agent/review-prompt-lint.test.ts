/**
 * 分镜评审叠加提示词合规判据：模型说通过但镜头提示词漏视觉圣经 / 额外负面词时，
 * promptLintIssues 把可读问题并进 shot.review.issues 并压成不过（与一致性读数同尺）。
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLMStructured: vi.fn(() => Promise.resolve({ pass: true, issues: [], suggestion: "" })),
  getLLMConfig: vi.fn(() => Promise.resolve({})),
}));
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig,
  completeLLMStructured,
  completeLLM: vi.fn(),
  getVisionLLMConfig: vi.fn(),
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { productionRepository } from "~/lib/core/repository-production";
import { production } from "~/server/db/schema";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";
import { reviewContent } from "./review-parts";

const tdb = getTestDb();
const USER = "user-lint";
const PROJ = "proj_lint";

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "lint@test.dev" });
  completeLLMStructured.mockReset();
  completeLLMStructured.mockResolvedValue({ pass: true, issues: [], suggestion: "" });
  getLLMConfig.mockResolvedValue({});
});

describe("分镜评审的提示词合规闸", () => {
  it("漏视觉圣经 / 额外负面词时并入问题清单并压成不过，写回 shot.review", async () => {
    await productionRepository.upsertForUser(USER, {
      id: PROJ,
      title: "夜班车",
      type: "short_video",
      tone: "冷峻",
      logline: "司机与乘客",
      scriptMarkdown: "# 剧本",
      scenes: [],
      characters: [],
      shots: [
        { id: "s1", index: 1, description: "空荡的路", negativePrompt: "lowres", prompt: "路" },
      ],
      progress: { stage: "script", rendered: false },
    });
    await tdb
      .update(production)
      .set({ negativeExtra: "文字水印", visualBible: "统一暖色调胶片 #2B3A67" })
      .where(eq(production.id, PROJ));
    const verdict = await reviewContent(USER, PROJ, "shot", "s1");
    expect(verdict.pass).toBe(false);
    expect(verdict.issues.some((issue) => issue.includes("统一暖色调胶片"))).toBe(true);
    expect(verdict.issues.some((issue) => issue.includes("文字水印"))).toBe(true);
    const row = await productionRepository.getForUser(USER, PROJ);
    const shots = Array.isArray(row?.shots) ? row.shots : [];
    expect(shots[0]).toMatchObject({ review: verdict });
  });

  it("视觉圣经 / 额外负面词齐全时不额外加问题，保留模型判定", async () => {
    await productionRepository.upsertForUser(USER, {
      id: PROJ,
      title: "夜班车",
      type: "short_video",
      tone: "冷峻",
      logline: "司机与乘客",
      scriptMarkdown: "# 剧本",
      scenes: [],
      characters: [],
      shots: [
        {
          id: "s1",
          index: 1,
          description: "空荡的路",
          negativePrompt: "lowres, 文字水印",
          prompt: "路，统一暖色调胶片 #2B3A67",
        },
      ],
      progress: { stage: "script", rendered: false },
    });
    await tdb
      .update(production)
      .set({ negativeExtra: "文字水印", visualBible: "统一暖色调胶片 #2B3A67" })
      .where(eq(production.id, PROJ));
    const verdict = await reviewContent(USER, PROJ, "shot", "s1");
    expect(verdict.pass).toBe(true);
    expect(verdict.issues).toEqual([]);
  });
});
