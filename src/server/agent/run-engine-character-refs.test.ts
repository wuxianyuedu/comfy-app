/**
 * 自主 run 的出场角色链路（角色一致性在自主链路可达）：
 * 分镜带出场角色名 → 角色 id、逐镜生图回落定妆照、角色引用不可达即阻断。
 * 用真实 productionRepository（内存 test-db）+ mock 掉 LLM / 生图 / 出片等外部能力。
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
// oxfmt-ignore
const synthesizeFirstFrame = vi.hoisted(() => vi.fn((_opts: unknown) => Promise.resolve({ imageUrl: "/api/generated/shot.png", taskId: "task-mock-1" })));
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory12(synthesizeFirstFrame),
);
vi.mock("~/server/film/preview", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory11(),
);
vi.mock("~/server/film/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory22(),
);
vi.mock("~/server/agent/review", () => ({
  reviewContent: vi.fn(() =>
    Promise.resolve({ pass: true, issues: [], suggestion: "", scoredAt: "t" }),
  ),
  reviewScript: vi.fn(() =>
    Promise.resolve({
      verdict: { pass: true, issues: [], suggestion: "", scoredAt: "t" },
      history: [],
    }),
  ),
  reviseScript: vi.fn(() => "# 改写后的剧本"),
  reviewShotImage: vi.fn(() =>
    Promise.resolve({ pass: true, issues: [], suggestion: "", scoredAt: "t" }),
  ),
}));
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { execCharacterRefs, execCharacterThreeViews } from "~/server/agent/run-character-refs";
import { approvePendingChangesForProject } from "~/server/lib/change-request";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run_chars";

function assertRecordArray(
  value: unknown,
  label: string,
): asserts value is Array<Record<string, unknown>> {
  if (!Array.isArray(value) || !value.every((item) => isRecord(item))) {
    throw new TypeError(`${label} 不是对象数组`);
  }
}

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
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: rest.scriptMarkdown ?? "",
    scenes: [],
    characters: rest.characters ?? [],
    shots: rest.shots ?? [],
    progress: { stage: "script", rendered: Boolean(rendered) },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  const base = normalizeProductionRun(row?.run);
  await productionRepository.updateRun(USER, PROJ, { ...base, ...run });
}

const readRow = () => productionRepository.getForUser(USER, PROJ);

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  resetRunLoopGuardsForTest();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("advanceRunLoop · 自主链路出场角色与定妆照", () => {
  it("分镜步：出场角色名解析成角色 id，匹配不到的名字在日志点名", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    completeLLMStructured.mockResolvedValueOnce([
      { sceneHeading: "海边", description: "日景", characterNames: ["小明", "路人"] },
    ]);
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [
          { id: "c1", name: "小明" },
          { id: "c2", name: "小红" },
        ],
      },
      { status: "running", approvalMode: "stage" },
    );
    await advanceRunLoop(USER, PROJ);
    await approvePendingChangesForProject({ userId: USER, projectId: PROJ, decidedBy: USER });
    const shots = (await readRow())?.shots;
    assertRecordArray(shots, "shots");
    expect(shots[0]?.["characterIds"]).toEqual(["c1"]);
    expect(warn.mock.calls.some((call) => String(call[0]).includes("路人"))).toBe(true);
    warn.mockRestore();
  });

  it("分镜步：五锚同场景逐字继承、场景切换采用模型新值，并写台词与接力来源", async () => {
    const anchors = {
      ambience: "雨声",
      geography: "天台",
      light: "逆光",
      timeOfDay: "黄昏",
      wardrobe: "红外套",
    };
    const nextAnchors = { ...anchors, geography: "街道", light: "霓虹", timeOfDay: "夜晚" };
    completeLLMStructured.mockResolvedValueOnce([
      {
        anchors,
        sceneHeading: "场景1 · 天台（黄昏）",
        description: "日景",
        characterNames: ["小明"],
        dialogue: "走",
        durationSec: 4,
      },
      {
        anchors: { ...anchors, light: "模型改字" },
        sceneHeading: "场景1 · 天台（黄昏）",
        description: "特写",
        characterNames: ["小明"],
        dialogue: "停",
        durationSec: 3,
      },
      {
        anchors: nextAnchors,
        sceneHeading: "场景2 · 街道（夜晚）",
        description: "转场",
        characterNames: ["小明"],
        durationSec: 2,
      },
    ]);
    await seed(
      { scriptMarkdown: "# 剧本", characters: [{ id: "c1", name: "小明" }] },
      { status: "running", approvalMode: "stage" },
    );
    await advanceRunLoop(USER, PROJ);
    await approvePendingChangesForProject({ userId: USER, projectId: PROJ, decidedBy: USER });
    const shots = (await readRow())?.shots;
    assertRecordArray(shots, "shots");
    expect(shots).toHaveLength(3);
    expect(shots[0]?.["anchors"]).toEqual(anchors);
    expect(shots[1]?.["anchors"]).toEqual(anchors);
    expect(shots[2]?.["anchors"]).toEqual(nextAnchors);
    expect(shots[0]?.["dialogue"]).toBe("走");
    expect(shots[1]?.["dialogue"]).toBe("停");
    expect(shots[0]?.["continuityFromShotId"]).toBeUndefined();
    expect(shots[1]?.["continuityFromShotId"]).toBe(shots[0]?.["id"]);
    expect(shots[2]?.["continuityFromShotId"]).toBeUndefined();
  });

  it("逐镜生图：镜头带角色 ⇒ 参考图含定妆照（角色一致性在自主链路可达）", async () => {
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [
          { id: "c1", name: "小明", portraitUrl: "/portrait-1.png" },
          { id: "c2", name: "小红", portraitUrl: "/portrait-2.png" },
        ],
        shots: [
          {
            id: "a",
            index: 0,
            prompt: "霓虹下的小明与小红",
            description: "两人出场",
            characterIds: ["c1", "c2"],
            duration: 3,
            rev: 0,
          },
        ],
        rendered: true,
      },
      {
        status: "running",
        approvalMode: "auto",
        imageWorkflowId: "wf-img",
        characterRefsDone: true,
        characterThreeViewsDone: true,
      },
    );
    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
    const arg = synthesizeFirstFrame.mock.calls[0]?.[0];
    if (!isRecord(arg)) {
      throw new TypeError("生图参数不是对象");
    }
    expect(arg["referenceImages"]).toEqual(["/portrait-1.png", "/portrait-2.png"]);
  });

  it("镜头引用不存在的角色 ⇒ 逐镜生图阻断（不出图、run 落 failed）", async () => {
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1", name: "小明", portraitUrl: "/portrait-1.png" }],
        shots: [
          {
            id: "a",
            index: 0,
            prompt: "p",
            description: "d",
            characterIds: ["ghost"],
            duration: 3,
            rev: 0,
          },
        ],
      },
      {
        status: "running",
        approvalMode: "auto",
        imageWorkflowId: "wf-img",
        characterRefsDone: true,
        characterThreeViewsDone: true,
      },
    );
    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
    expect(normalizeProductionRun((await readRow())?.run).status).toBe("failed");
  });

  it("分镜时长之和为 0 ⇒ 逐镜生图在出图前阻断，run 落 failed 且日志写明原因", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1", name: "小明" }],
        shots: [
          {
            id: "a",
            index: 0,
            prompt: "p",
            description: "d",
            characterIds: ["c1"],
            duration: 0,
            rev: 0,
          },
        ],
        rendered: true,
      },
      {
        status: "running",
        approvalMode: "auto",
        imageWorkflowId: "wf-img",
        characterRefsDone: true,
        characterThreeViewsDone: true,
      },
    );
    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
    const run = normalizeProductionRun((await readRow())?.run);
    expect(run.status).toBe("failed");
    expect(run.error).toContain("时长之和为 0");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("时长之和为 0"));
    warn.mockRestore();
  });

  it("定妆照生成失败 ⇒ logger.warn 带角色 id 与原因，run 日志保留失败行", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1", name: "小明", styleTags: [] }],
      },
      {},
    );
    const row = await readRow();
    if (!row) {
      throw new Error("seed 失败");
    }
    synthesizeFirstFrame.mockRejectedValueOnce(new Error("图类工作流 500"));
    const res = await execCharacterRefs(
      USER,
      PROJ,
      normalizeProductionRun({ status: "running", imageWorkflowId: "wf-img" }),
      row,
    );
    expect(res.ok).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("角色 c1 定妆照失败：图类工作流 500"),
    );
    expect(res.run?.log.some((step) => step.detail === "角色 c1 定妆照失败：图类工作流 500")).toBe(
      true,
    );
    warn.mockRestore();
  });

  it("三视图生成失败 ⇒ logger.warn 带角色 id 与原因，run 日志保留失败行", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1", name: "小明", portraitUrl: "/portrait-1.png", styleTags: [] }],
      },
      {},
    );
    const row = await readRow();
    if (!row) {
      throw new Error("seed 失败");
    }
    synthesizeFirstFrame.mockRejectedValueOnce(new Error("三视图工作流 500"));
    const res = await execCharacterThreeViews(
      USER,
      PROJ,
      normalizeProductionRun({ status: "running", imageWorkflowId: "wf-img" }),
      row,
    );
    expect(res.ok).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("角色 c1 三视图失败：三视图工作流 500"),
    );
    expect(
      res.run?.log.some((step) => step.detail === "角色 c1 三视图失败：三视图工作流 500"),
    ).toBe(true);
    warn.mockRestore();
  });
});
