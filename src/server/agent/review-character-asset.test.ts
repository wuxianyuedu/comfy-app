// 角色资产视觉评审落库：定妆照 / 三视图判定分别写回 character.portraitReview / threeViewReview。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig, getVisionLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn(),
  completeLLMStructured:
    vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(),
  getLLMConfig: vi.fn(() => ({})),
  getVisionLLMConfig: vi.fn<() => Promise<{ model: string } | null>>(() =>
    Promise.resolve({ model: "vision" }),
  ),
}));
vi.mock("~/lib/llm/server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory66(
    getLLMConfig,
    completeLLMStructured,
    completeLLM,
    getVisionLLMConfig,
  ),
);
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import { reviewCharacterAsset } from "~/server/agent/review";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_asset_review";

async function seed(characters: Array<unknown>) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "animation",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters,
    shots: [],
    progress: { stage: "script", rendered: false },
  });
}

async function characterRows(): Promise<Array<Record<string, unknown>>> {
  const row = await productionRepository.getForUser(USER, PROJ);
  const list = row?.characters;
  if (!Array.isArray(list) || !list.every((item) => isRecord(item))) {
    return [];
  }
  return list;
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
  completeLLMStructured.mockReset();
  completeLLMStructured.mockResolvedValue({ pass: true, issues: [], suggestion: "" });
  getVisionLLMConfig.mockReset();
  getVisionLLMConfig.mockResolvedValue({ model: "vision" });
});

describe("reviewCharacterAsset", () => {
  it("定妆照判定写回 portraitReview（不碰文本 review）", async () => {
    await seed([{ id: "c1", name: "小满", appearance: "短发", portraitUrl: "/p.png" }]);
    completeLLMStructured.mockResolvedValueOnce({
      pass: true,
      issues: [],
      suggestion: "",
      scores: { descriptionMatch: { score: 4, note: "一致" } },
    });
    const verdict = await reviewCharacterAsset(USER, PROJ, "c1", "portrait");
    // 项目 type=animation ⇒ 定妆照自动选动漫专属量表
    expect(verdict.rubricVersion).toBe("characterPortrait-anime-v1");
    const [character] = await characterRows();
    expect(character?.["portraitReview"]).toEqual(verdict);
    expect(character?.["review"]).toBeUndefined();
    expect(character?.["threeViewReview"]).toBeUndefined();
  });

  it("三视图判定写回 threeViewReview", async () => {
    await seed([
      {
        id: "c1",
        name: "小满",
        portraitUrl: "/p.png",
        threeViewUrl: "/tv.png",
      },
    ]);
    completeLLMStructured.mockResolvedValueOnce({ pass: false, issues: ["比例不一致"] });
    const verdict = await reviewCharacterAsset(USER, PROJ, "c1", "threeView");
    expect(verdict.pass).toBe(false);
    expect(verdict.rubricVersion).toBe("characterThreeView-anime-v1");
    const [character] = await characterRows();
    expect(character?.["threeViewReview"]).toEqual(verdict);
    expect(character?.["portraitReview"]).toBeUndefined();
  });

  it("角色不存在 → 可行动错误", async () => {
    await seed([]);
    await expect(reviewCharacterAsset(USER, PROJ, "missing", "portrait")).rejects.toThrow(
      /找不到要评审的角色/,
    );
  });

  it("没有视觉模型 → 抛可行动错误且不写判定", async () => {
    await seed([{ id: "c1", name: "小满", portraitUrl: "/p.png" }]);
    getVisionLLMConfig.mockResolvedValueOnce(null);
    await expect(reviewCharacterAsset(USER, PROJ, "c1", "portrait")).rejects.toThrow(
      /未配置具备图像输入能力的多模态模型/,
    );
    const [character] = await characterRows();
    expect(character?.["portraitReview"]).toBeUndefined();
  });
});
