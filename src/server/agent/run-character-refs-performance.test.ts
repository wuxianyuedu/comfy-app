// 角色定妆照阶段：生成表演参考时同批存代表帧；旧数据已有视频缺帧时补抽一帧。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { synthesize, generateActing, extractMidFrame } = vi.hoisted(() => ({
  synthesize: vi.fn((_opts: Record<string, unknown>) =>
    Promise.resolve({ imageUrl: "/api/generated/portrait.png", taskId: "t1" }),
  ),
  generateActing: vi.fn((_opts: Record<string, unknown>) =>
    Promise.resolve({
      frameUrl: "/api/generated/acting-frame.jpg",
      videoUrl: "/api/generated/acting.mp4",
    }),
  ),
  extractMidFrame: vi.fn((_url: string, _seconds: number) =>
    Promise.resolve<string | null>("/api/generated/repaired-frame.jpg"),
  ),
}));

vi.mock("~/lib/comfyui/firstframe", () => ({ synthesizeFirstFrame: synthesize }));
vi.mock("~/server/film/acting-reference", () => ({
  ACTING_REF_DURATION: 2,
  generateActingReference: generateActing,
}));
vi.mock("~/server/film/tail-frame", () => ({ extractMidFrameUrl: extractMidFrame }));
vi.mock("~/server/agent/review", () => ({
  reviewCharacterAsset: vi.fn(),
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});

import { isRecord } from "~/lib/is-record";
import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun } from "~/lib/production/run-types";
import { execCharacterRefs } from "~/server/agent/run-character-refs";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_perf_refs";

async function seed(characters: Array<unknown>) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters,
    shots: [],
    progress: { stage: "character", rendered: false },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  if (!row) {
    throw new Error("seed 失败");
  }
  return row;
}

function firstCharacter(characters: unknown): Record<string, unknown> {
  if (!Array.isArray(characters) || !isRecord(characters[0])) {
    throw new TypeError("角色卡不是对象数组");
  }
  return characters[0];
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
  synthesize.mockResolvedValue({ imageUrl: "/api/generated/portrait.png", taskId: "t1" });
  generateActing.mockResolvedValue({
    frameUrl: "/api/generated/acting-frame.jpg",
    videoUrl: "/api/generated/acting.mp4",
  });
});

describe("execCharacterRefs · 表演参考代表帧", () => {
  it("生成表演参考后同批写回 performanceUrl 与 performanceFrameUrl", async () => {
    const row = await seed([{ id: "c1", name: "阿宁", styleTags: [] }]);
    const res = await execCharacterRefs(
      USER,
      PROJ,
      normalizeProductionRun({
        status: "running",
        imageWorkflowId: "wf-img",
        videoWorkflowId: "wf-vid",
      }),
      row,
    );
    expect(res.ok).toBe(true);
    const stored = firstCharacter((await productionRepository.getForUser(USER, PROJ))?.characters);
    expect(stored["performanceUrl"]).toBe("/api/generated/acting.mp4");
    expect(stored["performanceFrameUrl"]).toBe("/api/generated/acting-frame.jpg");
  });

  it("旧角色已有表演参考视频但缺代表帧：不重生成视频，直接补抽一帧", async () => {
    const row = await seed([
      {
        id: "c1",
        name: "阿宁",
        portraitUrl: "/api/generated/old-portrait.png",
        performanceUrl: "/api/generated/old-acting.mp4",
        styleTags: [],
      },
    ]);
    const res = await execCharacterRefs(
      USER,
      PROJ,
      normalizeProductionRun({
        status: "running",
        imageWorkflowId: "wf-img",
        videoWorkflowId: "wf-vid",
      }),
      row,
    );
    expect(res.ok).toBe(true);
    expect(generateActing).not.toHaveBeenCalled();
    expect(extractMidFrame).toHaveBeenCalledWith("/api/generated/old-acting.mp4", 1);
    const stored = firstCharacter((await productionRepository.getForUser(USER, PROJ))?.characters);
    expect(stored["performanceFrameUrl"]).toBe("/api/generated/repaired-frame.jpg");
    expect(stored["performanceUrl"]).toBe("/api/generated/old-acting.mp4");
  });
});
