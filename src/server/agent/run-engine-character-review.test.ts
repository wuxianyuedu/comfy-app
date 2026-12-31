// 角色评审闭环（run 引擎）：文本评审动作、定妆照/三视图视觉评审、失败有界重做、缺多模态模型停人工。
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as PromptsModule from "~/lib/llm/prompts";

const { completeLLM, completeLLMStructured, getLLMConfig, getVisionLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string => "# 剧本"),
  completeLLMStructured:
    vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(),
  getLLMConfig: vi.fn(() => ({ model: "text" })),
  getVisionLLMConfig: vi.fn<() => Promise<{ model: string } | null>>(() =>
    Promise.resolve({ model: "vision" }),
  ),
}));
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig,
  completeLLM,
  completeLLMStructured,
  getVisionLLMConfig,
}));
vi.mock("~/lib/llm/prompts", async (importOriginal) => {
  const actual = await importOriginal<typeof PromptsModule>();
  return {
    ...actual,
    buildScriptMarkdownMessages: () => [{ role: "user", content: "x" }],
  };
});
// oxfmt-ignore
const synthesizeFirstFrame = vi.hoisted(() => vi.fn((_opts: unknown) => Promise.resolve({ imageUrl: "/generated/asset.png", taskId: "task-mock-1" })));
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory12(synthesizeFirstFrame),
);
vi.mock("~/server/film/preview", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory11(),
);
vi.mock("~/server/film/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory22(),
);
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
import { characterSchema } from "~/lib/workshop/types";
import { VISION_MODEL_UNAVAILABLE_MESSAGE } from "~/server/agent/review-parts";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run_char_review";
const SCRIPT = "# 剧本\n小满在雨夜出发。";
async function seed(characters: Array<unknown>, run: Partial<ProductionRun>) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: SCRIPT,
    scenes: [],
    characters: characters.map((character) => characterSchema.parse(character)),
    shots: [],
    progress: { stage: "script", rendered: false },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  const base = normalizeProductionRun(row?.run);
  await productionRepository.updateRun(USER, PROJ, {
    ...base,
    status: "running",
    approvalMode: "auto",
    autoReview: true,
    scriptReviewDigest: scriptDigestOf(SCRIPT),
    ...run,
  });
}

async function readRow() {
  return productionRepository.getForUser(USER, PROJ);
}

function charactersOf(row: Awaited<ReturnType<typeof readRow>>): Array<Record<string, unknown>> {
  const raw = row?.characters;
  if (!Array.isArray(raw) || !raw.every((item) => isRecord(item))) {
    return [];
  }
  return raw;
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
  vi.clearAllMocks();
  resetRunLoopGuardsForTest();
  completeLLMStructured.mockReset();
  getVisionLLMConfig.mockReset();
  getVisionLLMConfig.mockResolvedValue({ model: "vision" });
  synthesizeFirstFrame.mockResolvedValue({ imageUrl: "/generated/asset.png", taskId: "t1" });
});

describe("角色资产视觉评审 · 无多模态模型", () => {
  it("视觉评审报可行动错误 → 记未评审并停在人工停点", async () => {
    await seed([{ id: "c1", name: "小满", appearance: "短发", rev: 1 }], {
      reviewedCharacterRev: { c1: 1 },
      characterRefsDone: false,
      imageWorkflowId: "wf-img",
    });
    getVisionLLMConfig.mockResolvedValue(null);
    await advanceRunLoop(USER, PROJ);

    const row = await readRow();
    const run = normalizeProductionRun(row?.run);
    expect(run.status).toBe("awaiting_approval");
    expect(run.awaitingStage).toBe("character");
    expect(run.unreviewedCharacterIds).toEqual(["c1"]);
    const [character] = charactersOf(row);
    expect(typeof character?.["portraitUrl"]).toBe("string");
    expect(character?.["portraitReview"]).toBeUndefined();
    expect(run.log.some((step) => step.detail.includes(VISION_MODEL_UNAVAILABLE_MESSAGE))).toBe(
      true,
    );
    expect(run.log.some((step) => step.detail.includes("设置 → 模型适配"))).toBe(true);
    expect(completeLLMStructured).not.toHaveBeenCalled();
  });
});

describe("角色资产视觉评审 · 失败有界重做", () => {
  it("定妆照连续不过 → 重做 2 次后停人工，重做清旧图并换 rev", async () => {
    await seed([{ id: "c1", name: "小满", appearance: "短发", rev: 1 }], {
      reviewedCharacterRev: { c1: 1 },
      characterRefsDone: false,
      imageWorkflowId: "wf-img",
    });
    completeLLMStructured.mockResolvedValue({
      pass: false,
      issues: ["与角色卡不符"],
      suggestion: "重画",
    });
    await advanceRunLoop(USER, PROJ);

    const row = await readRow();
    const run = normalizeProductionRun(row?.run);
    expect(run.status).toBe("awaiting_approval");
    expect(run.awaitingStage).toBe("character");
    expect(run.portraitReviewAttempts).toEqual({ c1: 2 });
    expect(run.failedPortraitReviewRev).toEqual({ c1: 3 });
    expect(run.log.filter((step) => step.kind === "redo_character")).toHaveLength(2);
    expect(run.log.some((step) => step.detail.includes("定妆照评审未通过"))).toBe(true);
    const [character] = charactersOf(row);
    expect(character?.["rev"]).toBe(3);
    expect(character?.["portraitReview"]).toMatchObject({ pass: false });
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(3);
    expect(completeLLMStructured).toHaveBeenCalledTimes(3);
  });

  it("三视图连续不过 → 重做 2 次后停人工", async () => {
    await seed(
      [
        {
          id: "c1",
          name: "小满",
          appearance: "短发",
          rev: 1,
          portraitUrl: "/portrait.png",
          portraitReview: { pass: true, issues: [], suggestion: "", scoredAt: "t" },
        },
      ],
      {
        reviewedCharacterRev: { c1: 1 },
        characterRefsDone: true,
        characterThreeViewsDone: false,
        imageWorkflowId: "wf-img",
      },
    );
    completeLLMStructured.mockResolvedValue({
      pass: false,
      issues: ["三视图比例不一致"],
      suggestion: "重画",
    });
    await advanceRunLoop(USER, PROJ);

    const row = await readRow();
    const run = normalizeProductionRun(row?.run);
    expect(run.status).toBe("awaiting_approval");
    expect(run.awaitingStage).toBe("character");
    expect(run.threeViewReviewAttempts).toEqual({ c1: 2 });
    expect(run.failedThreeViewReviewRev).toEqual({ c1: 3 });
    expect(run.log.filter((step) => step.kind === "redo_character")).toHaveLength(2);
    expect(run.log.some((step) => step.detail.includes("三视图评审未通过"))).toBe(true);
    const [character] = charactersOf(row);
    expect(character?.["rev"]).toBe(3);
    expect(character?.["threeViewReview"]).toMatchObject({ pass: false });
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(3);
  });
});

describe("角色卡文本评审动作", () => {
  it("review_characters 未通过 → 携带评审意见重写角色卡；2 次耗尽停人工", async () => {
    await seed([{ id: "c1", name: "小满", appearance: "短发", rev: 1 }], {
      imageWorkflowId: "",
    });
    completeLLMStructured
      .mockResolvedValueOnce({
        pass: false,
        issues: ["设定单薄"],
        suggestion: "补充服装与气质",
      })
      .mockResolvedValueOnce({ appearance: "黑色短发，校服外套" })
      .mockResolvedValueOnce({
        pass: false,
        issues: ["设定仍单薄"],
        suggestion: "再补充",
      })
      .mockResolvedValueOnce({ appearance: "黑色短发，红色围巾，校服外套" })
      .mockResolvedValue({
        pass: false,
        issues: ["还是不够"],
        suggestion: "停",
      });
    await advanceRunLoop(USER, PROJ);

    const row = await readRow();
    const run = normalizeProductionRun(row?.run);
    expect(run.status).toBe("awaiting_approval");
    expect(run.awaitingStage).toBe("character");
    expect(run.characterReviewAttempts).toEqual({ c1: 2 });
    expect(run.log.filter((step) => step.kind === "review_characters")).toHaveLength(6);
    expect(run.log.filter((step) => step.kind === "redo_character")).toHaveLength(2);
    const [character] = charactersOf(row);
    expect(character?.["rev"]).toBe(3);
    expect(character?.["appearance"]).toBe("黑色短发，红色围巾，校服外套");
    const redoMsgs = completeLLMStructured.mock.calls[1]?.[1];
    const redoUser = Array.isArray(redoMsgs) && isRecord(redoMsgs[1]) ? redoMsgs[1] : {};
    expect(typeof redoUser["content"] === "string" ? redoUser["content"] : "").toContain(
      "设定单薄",
    );
  });
});
