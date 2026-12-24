// 逐镜生图带上 run 的视觉圣经 / 负面尾巴，并优先用 run.size 作为画幅。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
const logger = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("~/lib/core/logger", () => ({ logger }));
const synthesizeFirstFrame = vi.hoisted(() =>
  vi.fn<
    (
      _opts: Record<string, unknown>,
    ) => Promise<{ imageUrl: string; taskId: string; warnings?: Array<string> }>
  >(() => Promise.resolve({ imageUrl: "/api/generated/x.png", taskId: "t1" })),
);
vi.mock("~/lib/comfyui/firstframe", () => ({ synthesizeFirstFrame }));
const generateShotPreview = vi.hoisted(() =>
  vi.fn((_opts: Record<string, unknown>) => Promise.resolve(null)),
);
vi.mock("~/server/film/preview", () => ({ generateShotPreview }));

import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun, toRunView } from "~/lib/production/run-types";
import { execImages } from "~/server/agent/run-images";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_img";

async function seedRow(opts: { characterIds?: Array<string>; characters?: Array<unknown> } = {}) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters: opts.characters ?? [],
    shots: [
      {
        id: "a",
        index: 0,
        prompt: "原提示词",
        negativePrompt: "原负面",
        characterIds: opts.characterIds ?? [],
        referenceImages: [],
        params: { size: { ratio: "9:16 竖屏", clarity: "1M", multiple: 64 } },
      },
    ],
    progress: { stage: "script", rendered: false },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  if (!row) {
    throw new Error("seed 失败");
  }
  return row;
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("execImages · run 成片参数", () => {
  it("生图 prompt 含 visualBible、negative 含 negativeExtra；size 优先 run.size 比例", async () => {
    const row = await seedRow();
    const run = normalizeProductionRun({
      status: "running",
      imageWorkflowId: "wf_img",
      visualBible: "冷蓝夜景",
      negativeExtra: "no neon",
      size: { ratio: "16:9", clarity: "2k" },
    });
    const view = toRunView(row);
    const res = await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    expect(res.ok).toBe(true);
    const arg = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(String(arg.prompt)).toContain("原提示词");
    expect(String(arg.prompt)).toContain("冷蓝夜景");
    expect(String(arg.negative)).toContain("原负面");
    expect(String(arg.negative)).toContain("no neon");
    expect(arg.size).toEqual({ ratio: "16:9 横屏", clarity: "1M", multiple: 64 });
  });

  it("run 未给 size 时回落镜头 params 里的画幅", async () => {
    const row = await seedRow();
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    const arg = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(arg.size).toMatchObject({ ratio: "9:16 竖屏" });
  });

  it("服务端入队出现未生效参数 → run 摘要与 warnings 都带上提示", async () => {
    const row = await seedRow();
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    synthesizeFirstFrame.mockResolvedValueOnce({
      imageUrl: "/api/generated/x.png",
      taskId: "t1",
      warnings: ["负向提示词未生效"],
    });
    const res = await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    expect(res.warnings).toEqual(["负向提示词未生效"]);
    expect(res.summary).toContain("负向提示词未生效");
  });

  it("run 未带圣经/负面时回落项目行上的视觉圣经与负面清单", async () => {
    const row = { ...(await seedRow()), visualBible: "项目圣经", negativeExtra: "项目负面" };
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    const arg = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(String(arg.prompt)).toContain("项目圣经");
    expect(String(arg.negative)).toContain("项目负面");
  });

  it("单镜生图失败 → 留 warn 日志，并把镜头原因逐条写进 run 执行日志", async () => {
    const row = await seedRow();
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    synthesizeFirstFrame.mockRejectedValueOnce(new Error("图类工作流 500"));
    const res = await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    expect(res.ok).toBe(true);
    expect(res.summary).toContain("0 成功");
    expect(res.summary).toContain("/ 1 失败");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("镜头 a 生图失败：图类工作流 500"),
    );
    expect(res.run?.log.some((step) => step.detail === "镜头 a 生图失败：图类工作流 500")).toBe(
      true,
    );
  });

  it("按出场顺序收集角色 LoRA（去重）并同时传给草图预览与正式首帧", async () => {
    const row = await seedRow({
      characters: [
        {
          id: "c2",
          name: "小红",
          loraName: "lora-b",
          loraStrength: 0.4,
          styleTags: [],
          positivePrompt: "",
          negativePrompt: "",
          params: {},
        },
        {
          id: "c1",
          name: "小明",
          loraName: "lora-a",
          loraStrength: 0.8,
          styleTags: [],
          positivePrompt: "",
          negativePrompt: "",
          params: {},
        },
        {
          id: "c3",
          name: "小刚",
          loraName: "lora-a",
          loraStrength: 0.2,
          styleTags: [],
          positivePrompt: "",
          negativePrompt: "",
          params: {},
        },
      ],
      characterIds: ["c1", "c2", "c3"],
    });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    const expected = [
      { name: "lora-a", strength: 0.8 },
      { name: "lora-b", strength: 0.4 },
    ];
    expect(generateShotPreview.mock.calls[0]?.[0]).toMatchObject({ loras: expected });
    expect(synthesizeFirstFrame.mock.calls[0]?.[0]?.loras).toEqual(expected);
  });
});
