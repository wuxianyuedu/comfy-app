/**
 * 长剧本评审上下文单测：镜头评审按所在场景取剧本上下文，不再硬切前 4000 字。
 */
import { beforeEach, expect, it, vi } from "vitest";

const { completeLLMStructured, getLLMConfig, getVisionLLMConfig } = vi.hoisted(() => ({
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve({ pass: true, issues: [], suggestion: "" }),
  ),
  getLLMConfig: vi.fn(() => ({})),
  getVisionLLMConfig: vi.fn(() => ({ model: "vision" })),
}));
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig,
  completeLLMStructured,
  completeLLM: vi.fn(),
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
import { reviewContent } from "~/server/agent/review";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_rev_ctx";

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
  completeLLMStructured.mockReset();
  completeLLMStructured.mockResolvedValue({ pass: true, issues: [], suggestion: "" });
  getLLMConfig.mockResolvedValue({});
  getVisionLLMConfig.mockResolvedValue({ model: "vision" });
});

it("长剧本评审第 6 场镜头时，上下文取第 6 场而不是前 4000 字", async () => {
  const scenes = Array.from({ length: 6 }, (_, i) => {
    const order = i + 1;
    return `## 场景${order} · 第${order}场\n独有标记${order}，角色${order}号登场。${"剧情".repeat(1000)}`;
  });
  const scriptMarkdown = scenes.join("\n\n");
  expect(scriptMarkdown.length).toBeGreaterThan(8000);
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "夜班车",
    type: "short_video",
    tone: "冷峻",
    logline: "司机与乘客",
    scriptMarkdown,
    scenes: [],
    characters: [],
    shots: [
      {
        id: "s6",
        index: 6,
        sceneHeading: "场景6 · 第6场",
        description: "终章收束",
        prompt: "终章",
      },
    ],
    progress: { stage: "script", rendered: false },
  });
  await reviewContent(USER, PROJ, "shot", "s6");
  const call = completeLLMStructured.mock.calls.at(-1);
  const payload = JSON.stringify(call?.[1]);
  expect(payload).toContain("独有标记6");
  expect(payload).toContain("角色6号");
  expect(payload).not.toContain("独有标记1");
});
