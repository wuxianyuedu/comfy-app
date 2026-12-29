/**
 * run 引擎的剧本可拆守卫与类型 / 基调进分镜提示词。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string => "# 生成的剧本"),
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve([]),
  ),
  getLLMConfig: vi.fn(() => ({})),
}));
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig,
  completeLLM,
  completeLLMStructured,
}));
vi.mock("~/lib/llm/prompts", () => ({
  buildScriptMarkdownMessages: () => [{ role: "user", content: "x" }],
}));
vi.mock("~/lib/comfyui/firstframe", () => ({
  synthesizeFirstFrame: vi.fn(() => Promise.resolve({ imageUrl: "/x.png", taskId: "t" })),
}));
vi.mock("~/server/film/preview", () => ({
  generateShotPreview: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("~/server/film/orchestrator", () => ({
  createFilmFromProject: vi.fn(() => ({ id: "film-1", shots: 1 })),
  startFilm: vi.fn(() => undefined),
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
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { execStoryboard } from "~/server/agent/run-engine-execs-script";
import { db } from "~/server/db";
import { episode } from "~/server/db/schema";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-qa-run";
const PROJ = "proj_qa_run";

async function seed(
  content: Partial<{
    characters: Array<unknown>;
    scriptMarkdown: string;
    tone: string;
    type: string;
  }>,
  run: Partial<ProductionRun>,
) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: content.type ?? "short_video",
    tone: content.tone ?? "",
    logline: "",
    scriptMarkdown: content.scriptMarkdown ?? "",
    scenes: [],
    characters: content.characters ?? [],
    shots: [],
    progress: { stage: "script", rendered: false },
  });
  const base = normalizeProductionRun((await productionRepository.getForUser(USER, PROJ))?.run);
  await productionRepository.updateRun(USER, PROJ, { ...base, ...run });
}

function assertRecordArray(
  value: unknown,
  label: string,
): asserts value is Array<Record<string, unknown>> {
  if (!Array.isArray(value) || !value.every((item) => isRecord(item))) {
    throw new TypeError(`${label} 不是对象数组`);
  }
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  resetRunLoopGuardsForTest();
  seedUser(tdb, { id: USER, email: "qa@test.dev" });
  completeLLMStructured.mockReset();
  completeLLMStructured.mockResolvedValue([]);
});

describe("run 引擎 · 剧本可拆与类型基调进分镜", () => {
  it("拆不出可用场景：停在剧本阶段并给出不可拆原因，不调用后续模型", async () => {
    await seed(
      { scriptMarkdown: "## 场景1 · 咖啡馆\nV1 小满：你终于来了。" },
      { status: "running", approvalMode: "auto", autoReview: true },
    );
    await advanceRunLoop(USER, PROJ);
    const row = await productionRepository.getForUser(USER, PROJ);
    const run = normalizeProductionRun(row?.run);
    expect(run.status).toBe("awaiting_approval");
    expect(run.awaitingStage).toBe("script");
    expect(run.awaitingReason).toContain("剧本不可拆");
    expect(run.awaitingReason).toContain("缺少可视觉化的动作描述");
    expect(completeLLM).not.toHaveBeenCalled();
    expect(completeLLMStructured).not.toHaveBeenCalled();
  });

  it("分镜规划把类型 / 基调喂给模型，并写进镜头提示词固定前缀", async () => {
    completeLLMStructured.mockResolvedValueOnce([
      {
        anchors: {},
        cameraMove: "static",
        characterNames: [],
        description: "小满回头，雨夜霓虹映在脸上",
        dialogue: "",
        durationSec: 3,
        negativeHints: [],
        promptHints: { exposure: "", light: "", texture: "" },
        sceneHeading: "场景1 · 天台",
        shotType: "close",
      },
    ]);
    await seed(
      {
        characters: [{ id: "c1" }],
        scriptMarkdown: "## 场景1 · 天台\nΔ 小满冲上天台，回头望向雨夜。",
        tone: "悬疑",
        type: "animation",
      },
      { status: "running", approvalMode: "auto", autoReview: false },
    );
    const seeded = await productionRepository.getForUser(USER, PROJ);
    if (!seeded) {
      throw new Error("生产数据未写入");
    }
    const result = await execStoryboard(USER, PROJ, normalizeProductionRun(seeded.run), seeded);
    expect(result.ok).toBe(true);
    expect(completeLLMStructured).toHaveBeenCalledTimes(1);
    const promptText = JSON.stringify(completeLLMStructured.mock.calls[0]?.[1]);
    expect(promptText).toContain("项目基调：悬疑");
    expect(promptText).toContain("项目类型：动画；基调：悬疑");
    const row = await productionRepository.getForUser(USER, PROJ);
    const shots = row?.shots;
    assertRecordArray(shots, "shots");
    expect(String(shots[0]?.["prompt"])).toContain("风格基调 | 类型：动画；基调：悬疑");
  });

  it("项目归属集设了目标时长 ⇒ 分镜提示词带目标秒数，run 摘要带时长偏差", async () => {
    completeLLMStructured.mockResolvedValueOnce([
      {
        anchors: {},
        cameraMove: "static",
        characterNames: [],
        description: "小满回头，雨夜霓虹映在脸上",
        dialogue: "",
        durationSec: 3,
        negativeHints: [],
        promptHints: { exposure: "", light: "", texture: "" },
        sceneHeading: "场景1 · 天台",
        shotType: "close",
      },
    ]);
    await seed(
      {
        characters: [{ id: "c1" }],
        scriptMarkdown: "## 场景1 · 天台\nΔ 小满冲上天台，回头望向雨夜。",
      },
      { status: "running", approvalMode: "auto", autoReview: false },
    );
    await db.insert(episode).values({
      id: "ep-storyboard-target",
      seasonId: "season-1",
      projectId: PROJ,
      targetDurationSec: 180,
    });
    const seeded = await productionRepository.getForUser(USER, PROJ);
    if (!seeded) {
      throw new Error("生产数据未写入");
    }
    const result = await execStoryboard(USER, PROJ, normalizeProductionRun(seeded.run), seeded);
    expect(result.ok).toBe(true);
    const promptText = JSON.stringify(completeLLMStructured.mock.calls[0]?.[1]);
    expect(promptText).toContain("目标总时长：180 秒");
    expect(result.summary).toContain("分镜总时长 3s / 目标 180s（偏差 -177s，-98.3%）");
  });
});
