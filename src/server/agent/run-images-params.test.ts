// 逐镜生图带上 run 的视觉圣经 / 负面尾巴，并优先用 run.size 作为画幅。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
const logger = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory17(logger),
);
const synthesizeFirstFrame = vi.hoisted(() =>
  vi.fn<
    (
      _opts: Record<string, unknown>,
    ) => Promise<{ imageUrl: string; taskId: string; warnings?: Array<string> }>
  >(() => Promise.resolve({ imageUrl: "/api/generated/x.png", taskId: "t1" })),
);
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory12(synthesizeFirstFrame),
);
const generateShotPreview = vi.hoisted(() =>
  vi.fn<(opts: Record<string, unknown>) => Promise<string | null>>(() => Promise.resolve(null)),
);
vi.mock("~/server/film/preview", () => ({ generateShotPreview }));
import { asRecord } from "~/lib/is-record";
import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun, toRunView } from "~/lib/production/run-types";
import { execImages } from "~/server/agent/run-images";
import { db } from "~/server/db";
import { episode } from "~/server/db/schema";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_img";
function savedShot(saved: unknown): { previewUrl?: unknown; seed?: unknown } {
  const shots = asRecord(saved)?.["shots"];
  const shot = Array.isArray(shots) ? asRecord(shots[0]) : null;
  const params = asRecord(shot?.["params"]);
  return { previewUrl: shot?.["previewUrl"], seed: params?.["seed"] };
}
async function seedRow(
  opts: {
    characterIds?: Array<string>;
    characters?: Array<unknown>;
    duration?: number;
    params?: Record<string, unknown>;
    previewUrl?: string;
    referenceImages?: Array<string>;
    referenceRoles?: Array<string>;
  } = {},
) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters: opts.characters ?? [{ id: "c1" }],
    shots: [
      {
        id: "a",
        index: 0,
        prompt: "原提示词",
        negativePrompt: "原负面",
        characterIds: opts.characterIds ?? ["c1"],
        duration: opts.duration ?? 3,
        referenceImages: opts.referenceImages ?? [],
        ...(opts.referenceRoles === undefined ? {} : { referenceRoles: opts.referenceRoles }),
        ...(opts.previewUrl === undefined ? {} : { previewUrl: opts.previewUrl }),
        params: {
          size: { ratio: "9:16 竖屏", clarity: "1M", multiple: 64 },
          ...opts.params,
        },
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
    expect(String(arg["prompt"])).toContain("原提示词");
    expect(String(arg["prompt"])).toContain("冷蓝夜景");
    expect(String(arg["negative"])).toContain("原负面");
    expect(String(arg["negative"])).toContain("no neon");
    expect(arg["size"]).toEqual({ ratio: "16:9 横屏", clarity: "1M", multiple: 64 });
  });

  it("逐镜生图参考注解不进入模型提示词，角色 LoRA 与参考图顺序同源", async () => {
    const row = await seedRow({
      characterIds: ["c1"],
      characters: [
        {
          id: "c1",
          name: "小满",
          portraitUrl: "/portrait-1.png",
          loraName: "lora-a",
          loraStrength: 0.5,
        },
      ],
      referenceImages: ["/shot-1.png", "/shot-2.png"],
      referenceRoles: ["identity", "background"],
    });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    const arg = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(String(arg["prompt"])).not.toContain("@image_1=identity");
    expect(String(arg["prompt"])).not.toContain("@image_2=background");
    // 身份参考优先且不被镜头自带参考图挤掉
    expect(arg["referenceImages"]).toEqual(["/portrait-1.png", "/shot-1.png", "/shot-2.png"]);
    expect(arg["loras"]).toEqual([{ name: "lora-a", strength: 0.5 }]);
  });

  it("run 未给 size 时回落镜头 params 里的画幅", async () => {
    const row = await seedRow();
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    const arg = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(arg["size"]).toMatchObject({ ratio: "9:16 竖屏" });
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
    expect(String(arg["prompt"])).toContain("项目圣经");
    expect(String(arg["negative"])).toContain("项目负面");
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
    expect(synthesizeFirstFrame.mock.calls[0]?.[0]?.["loras"]).toEqual(expected);
  });

  it("草图与正式图同种子、同参考图、同提示词，种子写回镜头 params", async () => {
    const row = await seedRow({ referenceImages: ["/api/refs/one.png"] });
    generateShotPreview.mockResolvedValueOnce("/api/generated/preview.png");
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });

    const preview = generateShotPreview.mock.calls[0]?.[0] ?? {};
    const final = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(preview["seed"]).toEqual(expect.any(Number));
    expect(final["seed"]).toBe(preview["seed"]);
    expect(preview["referenceImages"]).toEqual(["/api/refs/one.png"]);
    expect(final["referenceImages"]).toEqual(preview["referenceImages"]);
    expect(preview["prompt"]).toBe(final["prompt"]);
    expect(String(preview["prompt"])).not.toContain("@image_1=identity");
    const saved = await productionRepository.getForUser(USER, PROJ);
    expect(savedShot(saved)).toEqual({
      previewUrl: "/api/generated/preview.png",
      seed: final["seed"],
    });
  });

  it("已有草图且带种子 → 复用草图，正式图沿用存储种子", async () => {
    const row = await seedRow({
      params: { seed: 12_345 },
      previewUrl: "/api/generated/existing-preview.png",
    });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    expect(generateShotPreview).not.toHaveBeenCalled();
    expect(synthesizeFirstFrame.mock.calls[0]?.[0]?.["seed"]).toBe(12_345);
    const saved = await productionRepository.getForUser(USER, PROJ);
    expect(savedShot(saved)).toEqual({
      previewUrl: "/api/generated/existing-preview.png",
      seed: 12_345,
    });
  });

  it("旧草图没有种子 → 用新种子重出草图并写回，正式图沿用同一种子", async () => {
    const row = await seedRow({ previewUrl: "/api/generated/old-preview.png" });
    generateShotPreview.mockResolvedValueOnce("/api/generated/new-preview.png");
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });

    const preview = generateShotPreview.mock.calls[0]?.[0] ?? {};
    const final = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(preview["seed"]).toBe(final["seed"]);
    const saved = await productionRepository.getForUser(USER, PROJ);
    expect(savedShot(saved)).toEqual({
      previewUrl: "/api/generated/new-preview.png",
      seed: final["seed"],
    });
  });

  it("旧草图缺种子且重出失败 → 清掉无法配对的旧草图，正式图仍按新种子出", async () => {
    const row = await seedRow({ previewUrl: "/api/generated/old-preview.png" });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });

    const preview = generateShotPreview.mock.calls[0]?.[0] ?? {};
    const final = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    expect(preview["seed"]).toBe(final["seed"]);
    const saved = await productionRepository.getForUser(USER, PROJ);
    expect(savedShot(saved)).toEqual({ previewUrl: "", seed: final["seed"] });
  });

  it("时长之和为 0 ⇒ 生图前阻断：不调用草图/正式生图，错误与日志逐条列出", async () => {
    const row = await seedRow({ duration: 0 });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    const res = await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("时长之和为 0");
    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
    expect(generateShotPreview).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("时长之和为 0"));
  });

  it("全部镜头无角色 ⇒ 阻断逐镜生图并给出原因", async () => {
    const row = await seedRow({ characterIds: [], characters: [] });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    const res = await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("全部镜头都没有关联角色");
    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
  });

  it("项目归属集设了目标时长 ⇒ 质量检查与 run 摘要都给出偏差读数", async () => {
    const row = await seedRow({ duration: 60 });
    await db.insert(episode).values({
      id: "ep-target",
      seasonId: "season-1",
      projectId: PROJ,
      targetDurationSec: 180,
    });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    const res = await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    expect(res.ok).toBe(true);
    expect(res.summary).toContain("分镜总时长 60s / 目标 180s（偏差 -120s，-66.7%）");
  });
});

describe("execImages · 表演参考只把代表帧放进图生图参考", () => {
  it("角色有表演参考视频与代表帧：预览与正式图收到代表帧，不出现 mp4", async () => {
    const row = await seedRow({
      characters: [
        {
          id: "c1",
          name: "小明",
          portraitUrl: "/portrait.png",
          performanceUrl: "/api/generated/acting.mp4",
          performanceFrameUrl: "/api/generated/acting-frame.jpg",
        },
      ],
      characterIds: ["c1"],
    });
    generateShotPreview.mockResolvedValueOnce("/api/generated/preview.png");
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    const preview = generateShotPreview.mock.calls[0]?.[0] ?? {};
    const final = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    for (const arg of [preview, final]) {
      const refs = Array.isArray(arg["referenceImages"]) ? arg["referenceImages"].map(String) : [];
      expect(refs).toContain("/api/generated/acting-frame.jpg");
      expect(refs).toContain("/portrait.png");
      expect(refs.some((url) => url.endsWith(".mp4"))).toBe(false);
      expect(String(arg["prompt"])).not.toContain("@image_1=performance");
      expect(String(arg["prompt"])).not.toContain("这是表演参考，只取神态与动作");
    }
  });

  it("旧角色只有表演参考视频没有代表帧：不把 mp4 塞进参考图槽", async () => {
    const row = await seedRow({
      characters: [
        {
          id: "c1",
          name: "小明",
          portraitUrl: "/portrait.png",
          performanceUrl: "/api/generated/acting.mp4",
        },
      ],
      characterIds: ["c1"],
    });
    const run = normalizeProductionRun({ status: "running", imageWorkflowId: "wf_img" });
    const view = toRunView(row);
    await execImages(USER, PROJ, run, row, { shotIds: ["a"], view });
    const final = synthesizeFirstFrame.mock.calls[0]?.[0] ?? {};
    const refs = Array.isArray(final["referenceImages"])
      ? final["referenceImages"].map(String)
      : [];
    expect(refs).toEqual(["/portrait.png"]);
    expect(String(final["prompt"])).not.toContain("@image_1=performance");
  });
});
