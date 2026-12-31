// 自主 run 出图前文本评审端到端单测：真实循环 + 生产仓，mock LLM / 生图 / 改写。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string | Promise<string> => "# 生成的剧本"),
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve([]),
  ),
  getLLMConfig: vi.fn(() => ({})),
}));
vi.mock("~/lib/llm/server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory29(
    getLLMConfig,
    completeLLM,
    completeLLMStructured,
  ),
);
vi.mock("~/lib/llm/prompts", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory15(),
);
const synthesizeFirstFrame = vi.hoisted(() =>
  vi.fn((_opts: unknown) =>
    Promise.resolve({ imageUrl: "/api/generated/shot.png", taskId: "task-mock-1" }),
  ),
);
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory12(synthesizeFirstFrame),
);
vi.mock("~/server/film/preview", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory11(),
);
const reviewContent = vi.hoisted(() =>
  vi.fn(
    (
      _u: string,
      _p: string,
      _k: string,
      _id: string,
    ): Promise<{
      issues: Array<string>;
      pass: boolean;
      scoredAt: string;
      suggestion: string;
    }> => Promise.resolve({ pass: true, issues: [], suggestion: "", scoredAt: "t" }),
  ),
);
const reviewShotImage = vi.hoisted(() =>
  vi.fn(
    (
      _u: string,
      _p: string,
      _id: string,
    ): Promise<{
      issues: Array<string>;
      pass: boolean;
      scoredAt: string;
      suggestion: string;
    }> => Promise.resolve({ pass: true, issues: [], suggestion: "", scoredAt: "t" }),
  ),
);
const regenerateShot = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("~/server/agent/review", () => ({
  reviewContent,
  reviewScript: vi.fn(),
  reviseScript: vi.fn(),
  reviewShotImage,
  regenerateShot,
}));
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import {
  normalizeProductionRun,
  scriptDigestOf,
  type ProductionRun,
} from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run";
const SCRIPT = "# 剧本";
const settled = (script: string) => ({
  scriptReviewDigest: scriptDigestOf(script),
  storyboardScriptDigest: scriptDigestOf(script),
});

async function seed(
  content: Partial<{
    characters: Array<unknown>;
    rendered: boolean;
    scriptMarkdown: string;
    shots: Array<unknown>;
  }>,
  run: Partial<ProductionRun>,
) {
  const { rendered, ...rest } = content;
  const shotDefaults = { characterIds: ["c1"], duration: 3 };
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: rest.scriptMarkdown ?? "",
    scenes: [],
    characters: rest.characters ?? [],
    shots: (rest.shots ?? []).map((s) => (isRecord(s) ? { ...shotDefaults, ...s } : s)),
    progress: { stage: "script", rendered: Boolean(rendered) },
  });
  const base = normalizeProductionRun((await productionRepository.getForUser(USER, PROJ))?.run);
  Object.assign(base, rendered ? { characterRefsDone: true, characterThreeViewsDone: true } : {});
  await productionRepository.updateRun(USER, PROJ, { ...base, ...run });
}

function shotFixture(over: Record<string, unknown> = {}) {
  return { id: "a", index: 0, prompt: "p", rev: 0, characterIds: ["c1"], duration: 3, ...over };
}

const readRow = () => productionRepository.getForUser(USER, PROJ);

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  resetRunLoopGuardsForTest();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

async function seedFreshShot(): Promise<void> {
  await seed(
    {
      scriptMarkdown: SCRIPT,
      characters: [{ id: "c1" }],
      shots: [shotFixture({ rev: 1 })],
      rendered: true,
    },
    {
      status: "running",
      approvalMode: "auto",
      autoReview: true,
      imageWorkflowId: "wf-img",
      videoShotRev: { a: 1 },
      ...settled(SCRIPT),
    },
  );
}

describe("advanceRunLoop · 出图前文本评审", () => {
  it("通过后生图只跑视觉评审，不重复调用文本评审", async () => {
    reviewContent.mockResolvedValue({ pass: true, issues: [], suggestion: "", scoredAt: "t" });
    reviewShotImage.mockResolvedValue({ pass: true, issues: [], suggestion: "", scoredAt: "t" });
    await seedFreshShot();
    await advanceRunLoop(USER, PROJ);
    expect(reviewContent).toHaveBeenCalledTimes(1);
    expect(reviewContent).toHaveBeenCalledWith(USER, PROJ, "shot", "a");
    expect(reviewShotImage).toHaveBeenCalledTimes(1);
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
    expect(regenerateShot).not.toHaveBeenCalled();
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.storyboardReviewedRev).toEqual({ a: 1 });
    expect(run.storyboardPassedRev).toEqual({ a: 1 });
    expect(run.reviewedShotRev).toEqual({ a: 1 });
    expect(run.status).toBe("done");
  });

  it("未通过：先改写提示词再花钱生图", async () => {
    reviewContent.mockResolvedValue({ pass: true, issues: [], suggestion: "", scoredAt: "t" });
    reviewShotImage.mockResolvedValue({ pass: true, issues: [], suggestion: "", scoredAt: "t" });
    reviewContent.mockResolvedValueOnce({
      pass: false,
      issues: ["提示词缺主体动作"],
      suggestion: "补主体动作",
      scoredAt: "t",
    });
    await seedFreshShot();
    await advanceRunLoop(USER, PROJ);
    expect(regenerateShot).toHaveBeenCalledWith(USER, PROJ, "a", "reprompt");
    expect(regenerateShot.mock.invocationCallOrder[0]).toBeLessThan(
      synthesizeFirstFrame.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.storyboardReviewedRev).toEqual({ a: 1 });
    expect(run.log.some((step) => step.kind === "review_storyboard")).toBe(true);
  });

  it("评审抛错 → 停 storyboard 人工停点，不花钱生图", async () => {
    reviewContent.mockResolvedValue({ pass: true, issues: [], suggestion: "", scoredAt: "t" });
    reviewShotImage.mockResolvedValue({ pass: true, issues: [], suggestion: "", scoredAt: "t" });
    reviewContent.mockRejectedValueOnce(new Error("文本模型 500"));
    await seedFreshShot();
    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run).toMatchObject({
      status: "awaiting_approval",
      awaitingStage: "storyboard",
      unreviewedShotIds: ["a"],
    });
    expect(run.log.some((step) => step.detail.includes("出图前文本评审失败：文本模型 500"))).toBe(
      true,
    );
  });
});
