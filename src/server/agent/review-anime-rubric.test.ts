// 动漫项目视觉评审：默认选 shotImage-anime-v1；脸部 / 手部 / 角色一致性任一低于阈值即不过。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLMStructured, getVisionLLMConfig } = vi.hoisted(() => ({
  completeLLMStructured:
    vi.fn<
      (
        cfg: unknown,
        msgs: Array<{ content: unknown; role: string }>,
        schema: unknown,
      ) => Promise<unknown>
    >(),
  getVisionLLMConfig: vi.fn(() => Promise.resolve({ model: "vision" })),
}));
vi.mock("~/lib/llm/server", () => ({
  completeLLMStructured,
  getVisionLLMConfig,
  getLLMConfig: vi.fn(() => Promise.resolve({})),
}));
vi.mock("~/lib/core/repository-production", () => ({ productionRepository: {} }));

import { scoreShotImage } from "./review-parts";

const PASS_SCORES = {
  faceIntegrity: { score: 4, note: "五官完整" },
  lineQuality: { score: 4, note: "线条稳定" },
  characterConsistency: { score: 4, note: "与定妆照一致" },
  hands: { score: 4, note: "五指正常" },
  perspectiveBackground: { score: 4, note: "透视成立" },
  celShading: { score: 4, note: "二分阴影干净" },
};

const SHOT = { id: "s1", prompt: "小满回头", shotType: "close", imageUrl: "/x.png" };

beforeEach(() => {
  completeLLMStructured.mockReset();
  getVisionLLMConfig.mockClear();
});

describe("scoreShotImage · 动漫量表与硬阈值", () => {
  it("type=animation 默认用 shotImage-anime-v1，提示词带六维与硬性判据", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: PASS_SCORES,
    });
    const verdict = await scoreShotImage({ type: "animation", characters: [] }, SHOT, "/x.png");
    expect(verdict.rubricVersion).toBe("shotImage-anime-v1");
    expect(verdict.pass).toBe(true);
    const content = completeLLMStructured.mock.calls[0]?.[1][0]?.content;
    const system = typeof content === "string" ? content : "";
    expect(system).toContain("脸部完整度");
    expect(system).toContain("线条质量");
    expect(system).toContain("赛璐璐着色");
    expect(system).toContain("硬性判据");
  });

  it("模型说通过但硬维度低于阈值 → 判不过", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: { ...PASS_SCORES, characterConsistency: { score: 2, note: "走形" } },
    });
    const verdict = await scoreShotImage({ type: "animation", characters: [] }, SHOT, "/x.png");
    expect(verdict.rubricVersion).toBe("shotImage-anime-v1");
    expect(verdict.pass).toBe(false);
  });

  it("非动漫项目沿用 shotImage-v1，不启用动漫硬阈值", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
    });
    const verdict = await scoreShotImage({ type: "short_video", characters: [] }, SHOT, "/x.png");
    expect(verdict.rubricVersion).toBe("shotImage-v1");
    expect(verdict.pass).toBe(true);
  });
});
