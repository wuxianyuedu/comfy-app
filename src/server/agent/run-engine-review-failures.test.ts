/**
 * 自主 run 评审失败的可见性：文本 / 视觉评审抛错不冒充通过，记未评审并停在人工停点。
 * 真实 productionRepository（内存 test-db）+ mock 掉 LLM 评审与外部能力。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { reviewContent, reviewShotImage, regenerateShot } = vi.hoisted(() => ({
  reviewContent: vi.fn(),
  reviewShotImage: vi.fn(),
  regenerateShot: vi.fn(() => Promise.resolve()),
}));
vi.mock("~/server/agent/review", () => ({
  reviewContent,
  reviewShotImage,
  regenerateShot,
  reviewScript: vi.fn(() =>
    Promise.resolve({
      verdict: { pass: true, issues: [], suggestion: "", scoredAt: "t" },
      history: [],
    }),
  ),
  reviseScript: vi.fn(() => "# 改写后的剧本"),
}));
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig: vi.fn(() => ({})),
  completeLLM: vi.fn(),
  completeLLMStructured: vi.fn(),
}));
vi.mock("~/lib/comfyui/firstframe", () => ({
  synthesizeFirstFrame: vi.fn(() => Promise.resolve({ imageUrl: "/x.png", taskId: "t" })),
}));
vi.mock("~/server/film/preview", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory11(),
);
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import {
  normalizeProductionRun,
  scriptDigestOf,
  type ProductionRun,
} from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_review_fail";

async function seed(): Promise<void> {
  const script = "# 剧本";
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: script,
    scenes: [],
    characters: [{ id: "c1" }],
    shots: [
      {
        id: "a",
        index: 0,
        prompt: "p",
        rev: 1,
        imageUrl: "/x.png",
        characterIds: ["c1"],
        duration: 3,
      },
    ],
    progress: { stage: "shots", rendered: true },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  const base = normalizeProductionRun(row?.run);
  const run: Partial<ProductionRun> = {
    status: "running",
    approvalMode: "auto",
    autoReview: true,
    processedShotRev: { a: 1 },
    videoShotRev: { a: 1 },
    scriptReviewDigest: scriptDigestOf(script),
    storyboardScriptDigest: scriptDigestOf(script),
  };
  await productionRepository.updateRun(USER, PROJ, { ...base, ...run });
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  resetRunLoopGuardsForTest();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
  reviewContent.mockResolvedValue({
    pass: true,
    issues: [],
    suggestion: "",
    scoredAt: "t",
  });
  reviewShotImage.mockResolvedValue({
    pass: true,
    issues: [],
    suggestion: "",
    scoredAt: "t",
  });
});

describe("advanceRunLoop · 评审失败不静默放行", () => {
  it("视觉评审抛错 → 记未评审、留日志并停在人工停点", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    reviewShotImage.mockRejectedValueOnce(new Error("多模态模型未配置"));
    await seed();
    await advanceRunLoop(USER, PROJ);
    const run = normalizeProductionRun((await productionRepository.getForUser(USER, PROJ))!.run);
    expect(run.status).toBe("awaiting_approval");
    expect(run.awaitingStage).toBe("shots");
    expect(run.reviewedShotRev).toEqual({});
    expect(run.unreviewedShotIds).toEqual(["a"]);
    expect(
      run.log.some((step) => step.detail.includes("镜头 a 视觉评审失败：多模态模型未配置")),
    ).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("镜头 a 视觉评审失败：多模态模型未配置"),
    );
  });

  it("文本评审抛错 → 不调用视觉评审、记未评审并停在人工停点", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    reviewContent.mockRejectedValueOnce(new Error("文本模型 500"));
    await seed();
    await advanceRunLoop(USER, PROJ);
    const run = normalizeProductionRun((await productionRepository.getForUser(USER, PROJ))!.run);
    expect(reviewShotImage).not.toHaveBeenCalled();
    expect(run.status).toBe("awaiting_approval");
    expect(run.reviewedShotRev).toEqual({});
    expect(run.unreviewedShotIds).toEqual(["a"]);
    expect(run.log.some((step) => step.detail.includes("镜头 a 文本评审失败：文本模型 500"))).toBe(
      true,
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("镜头 a 文本评审失败：文本模型 500"));
  });
});
