import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve({}),
  ),
  getLLMConfig: vi.fn(() => ({})),
}));
vi.mock("~/lib/llm/server", () => ({
  completeLLMStructured,
  getLLMConfig,
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});

import { isRecord } from "~/lib/is-record";
import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun } from "~/lib/production/run-types";
import { threeViewRefsOf } from "~/lib/workshop/acting-reference";
import { execCharacterRedo } from "~/server/agent/run-character-redo";
import { approvePendingChangesForProject } from "~/server/lib/change-request";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_redo_7056";

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

async function seedCharacter(extra: Record<string, unknown>) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters: [
      {
        id: "c1",
        name: "阿宁",
        appearance: "旧外貌",
        costume: "旧衣服",
        personality: "",
        styleTags: [],
        positivePrompt: "",
        negativePrompt: "",
        params: {},
        portraits: [{ url: "/old.png", source: "local" }],
        portraitUrl: "/old.png",
        performanceUrl: "/old-performance.mp4",
        performanceFrameUrl: "/old-performance.jpg",
        threeViewUrl: "/old-three-view.png",
        rev: 1,
        humanVerdict: {
          pass: false,
          note: "整个人重抽",
          at: "t",
          rev: 1,
          mode: "reextract",
        },
        ...extra,
      },
    ],
    shots: [],
    progress: { stage: "character", rendered: false },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  if (!row) {
    throw new Error("seed 失败");
  }
  return row;
}

describe("execCharacterRedo · 视觉派生资产清理", () => {
  it("reextract 清空三视图并重置三视图完成位，后续不注入旧参考", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      name: "阿宁",
      appearance: "银发",
      costume: "黑风衣",
    });
    const row = await seedCharacter({});
    const run = normalizeProductionRun({
      status: "running",
      characterRefsDone: true,
      characterThreeViewsDone: true,
    });
    const res = await execCharacterRedo(USER, PROJ, run, row, {
      kind: "redo_character",
      characterId: "c1",
      mode: "reextract",
    });
    expect(res.ok).toBe(true);
    await approvePendingChangesForProject({ userId: USER, projectId: PROJ, decidedBy: USER });
    const updated = await productionRepository.getForUser(USER, PROJ);
    const first = Array.isArray(updated?.characters) ? updated.characters[0] : undefined;
    if (!isRecord(first)) {
      throw new Error("角色未落库");
    }
    expect(first).toMatchObject({ appearance: "银发", costume: "黑风衣", rev: 2 });
    expect(first["portraits"]).toBeUndefined();
    expect(first["portraitUrl"]).toBeUndefined();
    expect(first["performanceUrl"]).toBeUndefined();
    expect(first["performanceFrameUrl"]).toBeUndefined();
    expect(first["threeViewUrl"]).toBeUndefined();
    expect(threeViewRefsOf(updated?.characters, ["c1"])).toEqual([]);
    expect(res.run?.characterRefsDone).toBe(false);
    expect(res.run?.characterThreeViewsDone).toBe(false);
  });

  it("rewrite 只改性格时保留三视图与完成位", async () => {
    completeLLMStructured.mockResolvedValueOnce({ personality: "更沉稳" });
    const row = await seedCharacter({
      humanVerdict: { pass: false, note: "性格稳一点", at: "t", rev: 1, mode: "rewrite" },
    });
    const run = normalizeProductionRun({
      status: "running",
      characterRefsDone: true,
      characterThreeViewsDone: true,
    });
    const res = await execCharacterRedo(USER, PROJ, run, row, {
      kind: "redo_character",
      characterId: "c1",
      mode: "rewrite",
    });
    expect(res.ok).toBe(true);
    await approvePendingChangesForProject({ userId: USER, projectId: PROJ, decidedBy: USER });
    const updated = await productionRepository.getForUser(USER, PROJ);
    expect(threeViewRefsOf(updated?.characters, ["c1"])).toEqual(["/old-three-view.png"]);
    expect(res.run?.characterThreeViewsDone).toBe(true);
  });
});
