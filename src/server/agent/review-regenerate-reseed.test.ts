/**
 * 单镜重出换种子判据：同一镜头连续两次 gacha 重出写入不同随机 `params.seed`，
 * 不再沿用旧种子复现同一张图。独立成文件，避免 review.test.ts 超出文件行数棘轮。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/llm/server", () => ({
  getLLMConfig: vi.fn(() => ({})),
  completeLLMStructured: vi.fn(),
  completeLLM: vi.fn(),
  getVisionLLMConfig: vi.fn(() => ({ model: "vision" })),
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import { regenerateShot } from "~/server/agent/review";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_review_reseed";

async function readSeed(): Promise<unknown> {
  const row = await productionRepository.getForUser(USER, PROJ);
  const shots = Array.isArray(row?.shots) ? row.shots : [];
  const shot = shots[0];
  const params = isRecord(shot) ? shot["params"] : undefined;
  return isRecord(params) ? params["seed"] : undefined;
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("regenerateShot 换种子", () => {
  it("同一镜头连续两次 gacha 重出写入不同随机 seed", async () => {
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
          prompt: "原提示词",
          imageUrl: "/x.png",
          rev: 0,
          params: { seed: 42, steps: 20 },
        },
      ],
      progress: { stage: "script", rendered: false },
    });
    await regenerateShot(USER, PROJ, "s1", "gacha");
    const first = await readSeed();
    expect(typeof first).toBe("number");
    expect(first).not.toBe(42);
    await regenerateShot(USER, PROJ, "s1", "gacha");
    const second = await readSeed();
    expect(typeof second).toBe("number");
    expect(second).not.toBe(first);
  });
});
