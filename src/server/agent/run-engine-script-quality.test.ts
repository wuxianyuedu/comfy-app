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
vi.mock("~/lib/comfyui/firstframe", () => ({
  synthesizeFirstFrame: vi.fn(() => Promise.resolve({ imageUrl: "/x.png", taskId: "t" })),
}));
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
        axisSide: "right",
        cameraMove: "static",
        characterNames: [],
        description: "小满回头，雨夜霓虹映在脸上",
        dialogue: "",
        durationSec: 3,
        negativeHints: [],
        promptHints: { exposure: "", light: "", texture: "" },
        sceneHeading: "场景1 · 天台",
        screenDirection: "toward-left",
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
    expect(shots[0]?.["screenDirection"]).toBe("toward-left");
    expect(shots[0]?.["axisSide"]).toBe("right");
  });

  it("项目归属集设了目标时长 ⇒ 分镜提示词带目标秒数，偏差过大时暂停等待评审", async () => {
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
    expect(result.ok).toBe(false);
    const promptText = JSON.stringify(completeLLMStructured.mock.calls[0]?.[1]);
    expect(promptText).toContain("目标总时长：180 秒");
    expect(result.error).toContain("分镜总时长偏离目标过大，已暂停等待评审");
    expect(result.error).toContain("镜头总时长 3s 与目标 180s 不在同一量级");
  });

  function draftShot(overrides: Record<string, unknown>) {
    return {
      anchors: {},
      axisSide: "left",
      cameraMove: "static",
      characterNames: ["小满"],
      description: "小满望向雨夜",
      dialogue: "",
      durationSec: 3,
      negativeHints: [],
      promptHints: { exposure: "", light: "", texture: "" },
      sceneHeading: "场景1 · 天台",
      screenDirection: "toward-right",
      shotType: "wide",
      ...overrides,
    };
  }

  it("autoReview 分镜质量评审不过 → 带问题意见定向重拆一次，修正后落库", async () => {
    completeLLMStructured
      .mockResolvedValueOnce([
        draftShot({ axisSide: "left", screenDirection: "toward-right" }),
        draftShot({ axisSide: "right", screenDirection: "toward-left", shotType: "close" }),
      ])
      .mockResolvedValueOnce([
        draftShot({ axisSide: "left", screenDirection: "toward-right" }),
        draftShot({ axisSide: "left", screenDirection: "toward-right", shotType: "close" }),
      ]);
    await seed(
      {
        characters: [{ id: "c1", name: "小满" }],
        scriptMarkdown: "## 场景1 · 天台\nΔ 小满冲上天台，回头。\nΔ 小满握紧栏杆。",
      },
      { status: "running", approvalMode: "auto", autoReview: true },
    );
    const seeded = await productionRepository.getForUser(USER, PROJ);
    if (!seeded) {
      throw new Error("生产数据未写入");
    }
    const result = await execStoryboard(USER, PROJ, normalizeProductionRun(seeded.run), seeded);
    expect(result.ok).toBe(true);
    expect(result.summary).toContain("已定向重拆 1 次");
    expect(completeLLMStructured).toHaveBeenCalledTimes(2);
    const retryPrompt = JSON.stringify(completeLLMStructured.mock.calls[1]?.[1]);
    expect(retryPrompt).toContain("上一版分镜存在以下质量问题");
    expect(retryPrompt).toContain("涉嫌越轴");
    const row = await productionRepository.getForUser(USER, PROJ);
    const shots = row?.shots;
    assertRecordArray(shots, "shots");
    expect(shots.map((shot) => shot["axisSide"])).toEqual(["left", "left"]);
  });

  it("定向重拆有界：二次仍越轴不再重试，摘要标出仍有阻断", async () => {
    const bad = [
      draftShot({ axisSide: "left", screenDirection: "toward-right" }),
      draftShot({ axisSide: "right", screenDirection: "toward-left", shotType: "close" }),
    ];
    completeLLMStructured.mockResolvedValueOnce(bad).mockResolvedValueOnce(bad);
    await seed(
      {
        characters: [{ id: "c1", name: "小满" }],
        scriptMarkdown: "## 场景1 · 天台\nΔ 小满冲上天台，回头。\nΔ 小满握紧栏杆。",
      },
      { status: "running", approvalMode: "auto", autoReview: true },
    );
    const seeded = await productionRepository.getForUser(USER, PROJ);
    if (!seeded) {
      throw new Error("生产数据未写入");
    }
    const result = await execStoryboard(USER, PROJ, normalizeProductionRun(seeded.run), seeded);
    expect(result.ok).toBe(true);
    expect(completeLLMStructured).toHaveBeenCalledTimes(2);
    expect(result.summary).toContain("已定向重拆 1 次");
    expect(result.summary).toContain("仍有阻断");
  });

  it("run 拆镜按标题匹配场景并写回 scenes：sceneId 非空率与标题可解析率均为 100%，提示词带入场景与五锚", async () => {
    completeLLMStructured.mockResolvedValueOnce([
      draftShot({
        anchors: {
          ambience: "雨声与霓虹电流声",
          geography: "天台东北角",
          light: "冷蓝霓虹顶光",
          timeOfDay: "雨夜",
          wardrobe: "小满：湿透的风衣",
        },
        sceneHeading: "场景1 · 天台（雨夜）",
        shotType: "wide",
      }),
      draftShot({
        anchors: {},
        description: "小满在咖啡馆门口收伞",
        sceneHeading: "街角咖啡馆（清晨）",
        shotType: "medium",
      }),
    ]);
    await seed(
      {
        characters: [
          {
            ageGender: "女，20 岁",
            appearance: "短发",
            costume: "深色风衣",
            id: "c1",
            name: "小满",
          },
        ],
        scriptMarkdown:
          "## 场景1 · 天台（雨夜）\nΔ 小满冲上天台，回头。\n## 场景2 · 街角咖啡馆（清晨）\nΔ 小满在门口收伞。",
      },
      { status: "running", approvalMode: "auto", autoReview: false },
    );
    const seeded = await productionRepository.getForUser(USER, PROJ);
    if (!seeded) {
      throw new Error("生产数据未写入");
    }
    const result = await execStoryboard(USER, PROJ, normalizeProductionRun(seeded.run), seeded);
    expect(result.ok).toBe(true);
    const row = await productionRepository.getForUser(USER, PROJ);
    const scenes = row?.scenes;
    const shots = row?.shots;
    assertRecordArray(scenes, "scenes");
    assertRecordArray(shots, "shots");
    expect(scenes).toHaveLength(2);
    const sceneIds = new Set(scenes.map((scene) => String(scene["id"])));
    const sceneHeadings = scenes.map((scene) => String(scene["heading"]));
    const textField = (value: unknown): string => (typeof value === "string" ? value : "");
    const nonEmptySceneIdRate =
      shots.filter((shot) => textField(shot["sceneId"]) !== "").length / shots.length;
    const resolvableHeadingRate =
      shots.filter((shot) => {
        const heading = textField(shot["sceneHeading"]);
        return sceneHeadings.some(
          (sceneHeading) =>
            sceneHeading === heading ||
            sceneHeading.includes(heading) ||
            heading.includes(sceneHeading),
        );
      }).length / shots.length;
    expect(nonEmptySceneIdRate).toBe(1);
    expect(resolvableHeadingRate).toBe(1);
    expect(shots.every((shot) => sceneIds.has(String(shot["sceneId"])))).toBe(true);
    expect(shots[0]?.["sceneId"]).not.toBe(shots[1]?.["sceneId"]);
    const firstPrompt = String(shots[0]?.["prompt"]);
    expect(firstPrompt).toContain("@天台（只取空间）");
    expect(firstPrompt).toContain("连续性锚｜地理锚：天台东北角；时段锚：雨夜");
    expect(firstPrompt).toContain("光线 | 冷蓝霓虹顶光");
    expect(firstPrompt).toContain("服装锚：小满：湿透的风衣");
    expect(String(shots[1]?.["prompt"])).toContain("@街角咖啡馆（只取空间）");
  });

  it("非 autoReview 不做定向重拆，只生成一次", async () => {
    completeLLMStructured.mockResolvedValueOnce([
      draftShot({ axisSide: "left", screenDirection: "toward-right" }),
      draftShot({ axisSide: "right", screenDirection: "toward-left", shotType: "close" }),
    ]);
    await seed(
      {
        characters: [{ id: "c1", name: "小满" }],
        scriptMarkdown: "## 场景1 · 天台\nΔ 小满冲上天台，回头。\nΔ 小满握紧栏杆。",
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
    expect(result.summary).not.toContain("定向重拆");
  });
});
