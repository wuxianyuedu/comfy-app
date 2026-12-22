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
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig,
  completeLLM,
  completeLLMStructured,
}));
vi.mock("~/lib/llm/prompts", () => ({
  buildScriptMarkdownMessages: () => [{ role: "user", content: "x" }],
}));
// oxfmt-ignore
const synthesizeFirstFrame = vi.hoisted(() => vi.fn((_opts: unknown) => Promise.resolve({ imageUrl: "/api/generated/shot.png", taskId: "task-mock-1" })));
vi.mock("~/lib/comfyui/firstframe", () => ({ synthesizeFirstFrame }));
vi.mock("~/server/film/preview", () => ({
  generateShotPreview: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("~/server/film/orchestrator", () => ({
  createFilmFromProject: vi.fn(() => ({ id: "film-1", shots: 1 })),
  startFilm: vi.fn(() => undefined),
}));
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
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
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
    const shots = (await readRow())?.shots;
    assertRecordArray(shots, "shots");
    expect(shots[0]?.characterIds).toEqual(["c1"]);
    expect(warn.mock.calls.some((call) => String(call[0]).includes("路人"))).toBe(true);
    warn.mockRestore();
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
            rev: 0,
          },
        ],
        rendered: true,
      },
      { status: "running", approvalMode: "auto", imageWorkflowId: "wf-img" },
    );
    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
    const arg = synthesizeFirstFrame.mock.calls[0]?.[0];
    if (!isRecord(arg)) {
      throw new TypeError("生图参数不是对象");
    }
    expect(arg.referenceImages).toEqual(["/portrait-1.png", "/portrait-2.png"]);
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
            rev: 0,
          },
        ],
      },
      { status: "running", approvalMode: "auto", imageWorkflowId: "wf-img" },
    );
    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
    expect(normalizeProductionRun((await readRow())?.run).status).toBe("failed");
  });
});
