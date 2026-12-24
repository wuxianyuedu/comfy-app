// 评审文本的镜号展示：经 shotLabel 统一，历史 0 号数据不再打印「镜号 0」。
import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/llm/server", () => ({
  completeLLM: vi.fn(),
  completeLLMStructured: vi.fn(),
  getLLMConfig: vi.fn(() => ({})),
  getVisionLLMConfig: vi.fn(() => ({ model: "vision" })),
}));

import { shotReviewText } from "./review-parts";

describe("shotReviewText 镜号", () => {
  it("1 起镜号原样打印；0 号旧数据兜底为 1，不出现镜号 0", () => {
    expect(shotReviewText({ index: 1, description: "日景", prompt: "海边" })).toContain("镜号 1");
    const legacy = shotReviewText({ index: 0, description: "日景", prompt: "海边" });
    expect(legacy).not.toContain("镜号 0");
    expect(legacy).toContain("镜号 1");
  });
});
