/**
 * 剧本评审确定性质量检查：重复 / 篇幅 / 可拍性低分进入判定与定向改写。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig, getVisionLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn(
    (_cfg: unknown, _msgs: unknown): string => "场景1 · 天台\nΔ 小满独自站在天台边。",
  ),
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve({ pass: true, issues: [], suggestion: "" }),
  ),
  getLLMConfig: vi.fn(() => ({})),
  getVisionLLMConfig: vi.fn(() => ({ model: "vision" })),
}));
vi.mock("~/lib/llm/server", () => ({
  completeLLM,
  completeLLMStructured,
  getLLMConfig,
  getVisionLLMConfig,
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { productionRepository } from "~/lib/core/repository-production";
import { reviewScript, reviseScript } from "~/server/agent/review";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-qa";
const PROJ = "proj_qa";

const HIGH_SCORES = {
  consistency: { note: "基调一致", score: 5 },
  concreteness: { note: "画面具体", score: 5 },
  dialogue: { note: "台词可用", score: 4 },
  filmability: { note: "动作具体", score: 5 },
  lengthPacing: { note: "篇幅正常", score: 5 },
  repetition: { note: "没有重复", score: 5 },
  structure: { note: "结构完整", score: 5 },
};

const REPEATED_SCRIPT = [
  "场景1 · 天台\nΔ 小满爬上天台，风吹起她的裙摆，她望向远方。\nV1 小满：我必须找到答案。",
  "场景2 · 巷口\nΔ 小满冲进雨夜巷口，雨水打湿她的外套，脚步越来越快。\nV1 小满：别想逃过这一次。",
  "场景3 · 天台\nΔ 小满爬上天台，风吹起她的裙摆，她望向远方。\nV1 小满：我必须找到答案。",
  "场景4 · 巷口\nΔ 小满冲进雨夜巷口，雨水打湿她的外套，脚步越来越快。\nV1 小满：别想逃过这一次。",
].join("\n\n");

async function seedScript(scriptMarkdown: string, type = "short_video", tone = "悬疑") {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "天台",
    type,
    tone,
    logline: "",
    scriptMarkdown,
    scenes: [],
    characters: [],
    shots: [],
    progress: { stage: "script", rendered: false },
  });
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "qa@test.dev" });
  completeLLM.mockReset();
  completeLLMStructured.mockReset();
  getLLMConfig.mockReset();
  getLLMConfig.mockResolvedValue({});
});

describe("reviewScript · 确定性质量检查", () => {
  it("后半段重复的剧本：重复度低分强制不通过，确定性说明进提示词并进定向改写", async () => {
    await seedScript(REPEATED_SCRIPT);
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: HIGH_SCORES,
    });
    const outcome = await reviewScript(USER, PROJ);
    expect(outcome.verdict.rubricVersion).toBe("script-v2");
    expect(outcome.verdict.pass).toBe(false);
    expect(outcome.verdict.scores?.["repetition"]?.score).toBeLessThanOrEqual(2);
    expect(outcome.verdict.issues.join("；")).toContain("重复度低");
    const promptPayload = JSON.stringify(completeLLMStructured.mock.calls.at(-1)?.[1]);
    expect(promptPayload).toContain("确定性检查结果");
    expect(promptPayload).toContain("重复度（repetition）");
    expect(promptPayload).toContain("评分上限");

    completeLLM.mockResolvedValueOnce("场景1 · 天台\nΔ 小满独自站在天台边，风停了。");
    await reviseScript(USER, PROJ);
    const revisionPayload = JSON.stringify(completeLLM.mock.calls.at(-1)?.[1]);
    expect(revisionPayload).toContain("重复度");
    expect(revisionPayload).toContain("重复段落");
  });

  it("篇幅失控的剧本：篇幅与节奏低分强制不通过", async () => {
    const overlong = Array.from(
      { length: 12 },
      (_, index) =>
        `场景${index + 1} · 地点${index + 1}\nΔ ${"小满在暴雨里奔跑并回头张望。".repeat(110)}`,
    ).join("\n\n");
    await seedScript(overlong);
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: HIGH_SCORES,
    });
    const outcome = await reviewScript(USER, PROJ);
    expect(outcome.verdict.pass).toBe(false);
    expect(outcome.verdict.scores?.["lengthPacing"]?.score).toBeLessThanOrEqual(2);
    expect(outcome.verdict.issues.join("；")).toContain("篇幅与节奏");
  });

  it("拆不出可用场景的剧本：可拍性低分强制不通过", async () => {
    await seedScript("## 场景1 · 咖啡馆\nV1 小满：你来了。");
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: HIGH_SCORES,
    });
    const outcome = await reviewScript(USER, PROJ);
    expect(outcome.verdict.pass).toBe(false);
    expect(outcome.verdict.scores?.["filmability"]?.score).toBeLessThanOrEqual(2);
    expect(outcome.verdict.issues.join("；")).toContain("可拍性");
  });
});
