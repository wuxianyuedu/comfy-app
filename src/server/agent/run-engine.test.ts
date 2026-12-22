/**
 * run 执行引擎单测（Phase 6 · P6-2）——只测**循环控制**（计划→执行→写回→审批/暂停/完成），
 * 用真实 productionRepository（内存 test-db）+ mock 掉 LLM / 生图 / 出片这些外部能力。
 * 真正的模型/ComfyUI 端到端产出需在有模型与 ComfyUI 的环境另行验证。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string | Promise<string> => "# 生成的剧本"),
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
/* 草图预览（ISSUE #5216）是额外一条生图调用：默认返回「没出成」，保持既有「每镜一次正式生图」
 * 的断言口径；草图本身的产出与回写另由 storyboard-quality 的用例判。 */
vi.mock("~/server/film/preview", () => ({
  generateShotPreview: vi.fn(() => Promise.resolve(null)),
}));
// 引擎经服务端成片编排起片（createFilmFromProject + startFilm），mock 掉避免真跑管线。
vi.mock("~/server/film/orchestrator", () => ({
  createFilmFromProject: vi.fn(() => ({ id: "film-1", shots: 1 })),
  startFilm: vi.fn(() => undefined),
}));
// 自动评审执行器调 reviewContent / reviewScript / reviseScript / reviewShotImage（LLM 判定与改写）——
// mock 掉，按用例返回。默认文本与视觉都通过，只测「循环控制」本身；双裁判语义见下方专用用例。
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
const reviewScript = vi.hoisted(() =>
  vi.fn(
    (
      _u: string,
      _p: string,
    ): Promise<{
      history: Array<unknown>;
      verdict: {
        issues: Array<string>;
        pass: boolean;
        scoredAt: string;
        suggestion: string;
      };
    }> =>
      Promise.resolve({
        verdict: { pass: true, issues: [], suggestion: "", scoredAt: "t" },
        history: [],
      }),
  ),
);
const reviseScript = vi.hoisted(() => vi.fn((_u: string, _p: string) => "# 改写后的剧本"));
vi.mock("~/server/agent/review", () => ({
  reviewContent,
  reviewScript,
  reviseScript,
  reviewShotImage,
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
import {
  normalizeProductionRun,
  scriptDigestOf,
  type ProductionRun,
} from "~/lib/production/run-types";
import { advanceRunLoop, gateStageFor, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run";

/** `unknown` 收窄成对象数组；不是对象数组就当场抛。 */
function assertRecordArray(
  value: unknown,
  label: string,
): asserts value is Array<Record<string, unknown>> {
  if (!Array.isArray(value) || !value.every((item) => isRecord(item))) {
    throw new TypeError(`${label} 不是对象数组`);
  }
}

/** 建/改生产数据行：内容列 + progress + run 列（run 直接写库，模拟 start 之后的状态）。 */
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

describe("advanceRunLoop", () => {
  it("非 running（idle/paused/cancelled）→ 立即让位，不做任何动作", async () => {
    await seed({}, { status: "paused" });
    await advanceRunLoop(USER, PROJ);
    expect(completeLLM).not.toHaveBeenCalled();
    expect((await readRow())!.run).toMatchObject({ status: "paused" });
  });

  it("stage 模式：跑完剧本这一步就停下等点头，不越界", async () => {
    await seed({}, { status: "running", approvalMode: "stage" });
    await advanceRunLoop(USER, PROJ);
    expect(completeLLM).toHaveBeenCalledTimes(1);
    const row = await readRow();
    expect(row!.scriptMarkdown).toBe("# 生成的剧本");
    expect(normalizeProductionRun(row!.run)).toMatchObject({
      status: "awaiting_approval",
      awaitingStage: "script",
      stage: "script",
    });
    // 执行日志：这一步追加了一条 generate_script 成功记录（含产出摘要）
    const steps = normalizeProductionRun(row!.run).log;
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      kind: "generate_script",
      ok: true,
    });
    expect(steps[0]!.detail).toMatch(/^已生成剧本（\d+ 字）$/);
  });

  it("同一项目并发 kick 收敛为一条循环（#3829）：动作只执行一遍，不会并行推进两套", async () => {
    await seed({}, { status: "running", approvalMode: "stage" });
    // 第一拍还没落定就再 kick 一次（双击 / resume·approve 与上一轮重叠的形状）：
    // per-project 在飞表应当把第二次调用并到同一条循环上。
    const first = advanceRunLoop(USER, PROJ);
    const second = advanceRunLoop(USER, PROJ);
    await Promise.all([first, second]);
    // 剧本生成是这条循环的第一个动作：被并发拉起两次的话，这里会记到 2。
    expect(completeLLM).toHaveBeenCalledTimes(1);
    const row = await readRow();
    expect(normalizeProductionRun(row!.run)).toMatchObject({ status: "awaiting_approval" });
  });

  it("角色步：completeLLMStructured 产出写入 characters 后停在角色阶段等确认", async () => {
    completeLLMStructured.mockResolvedValueOnce([{ name: "阿宁", appearance: "短发" }]);
    await seed({ scriptMarkdown: "# 剧本" }, { status: "running", approvalMode: "stage" });
    await advanceRunLoop(USER, PROJ);
    const row = await readRow();
    const characters = row?.characters;
    assertRecordArray(characters, "characters");
    expect(characters[0]).toMatchObject({
      name: "阿宁",
    });
    expect(normalizeProductionRun(row!.run).awaitingStage).toBe("character");
  });

  it("角色否决 rewrite：定向改写字段、rev+1、旧裁决失效（#2623）", async () => {
    completeLLMStructured.mockResolvedValueOnce({ appearance: "蓝色外套" });
    await seed(
      {
        characters: [
          {
            id: "c1",
            name: "阿宁",
            appearance: "旧外套",
            costume: "",
            personality: "",
            positivePrompt: "",
            negativePrompt: "",
            params: {},
            rev: 1,
            humanVerdict: {
              pass: false,
              note: "外套不对",
              at: "t",
              rev: 1,
              mode: "rewrite",
            },
          },
        ],
        scriptMarkdown: "# 剧本",
      },
      {
        approvalMode: "stage",
        autoReview: true,
        scriptReviewDigest: scriptDigestOf("# 剧本"),
        status: "running",
      },
    );
    await advanceRunLoop(USER, PROJ);
    const row = await readRow();
    const characters = row?.characters;
    assertRecordArray(characters, "characters");
    expect(characters[0]).toMatchObject({
      appearance: "蓝色外套",
      rev: 2,
      humanVerdict: { pass: false, rev: 1, mode: "rewrite" },
    });
    expect(normalizeProductionRun(row!.run).awaitingStage).toBe("character");
  });

  it("角色否决 reextract：替换角色字段、清旧定妆照、rev+1（#2623）", async () => {
    completeLLMStructured.mockResolvedValueOnce({
      name: "阿宁",
      appearance: "银发",
      costume: "黑风衣",
    });
    await seed(
      {
        characters: [
          {
            id: "c1",
            name: "阿宁",
            appearance: "旧外貌",
            costume: "旧衣服",
            personality: "",
            positivePrompt: "",
            negativePrompt: "",
            params: {},
            portraits: [{ url: "/old.png", source: "local" }],
            portraitUrl: "/old.png",
            rev: 1,
            humanVerdict: {
              pass: false,
              note: "整个人重抽",
              at: "t",
              rev: 1,
              mode: "reextract",
            },
          },
        ],
        scriptMarkdown: "# 剧本",
      },
      {
        approvalMode: "stage",
        autoReview: true,
        scriptReviewDigest: scriptDigestOf("# 剧本"),
        status: "running",
      },
    );
    await advanceRunLoop(USER, PROJ);
    const row = await readRow();
    const characters = row?.characters;
    assertRecordArray(characters, "characters");
    expect(characters[0]).toMatchObject({ appearance: "银发", costume: "黑风衣", rev: 2 });
    expect(characters[0]?.portraitUrl).toBeUndefined();
    expect(characters[0]?.portraits).toBeUndefined();
    expect(normalizeProductionRun(row!.run).characterRefsDone).toBe(false);
  });

  it("角色定妆照：可选一步出图回写角色卡，并置已尝试位不重复出（#5218）", async () => {
    await seed(
      {
        characters: [
          {
            ageGender: "",
            appearance: "短发少女",
            costume: "",
            id: "c1",
            name: "阿宁",
            negativePrompt: "",
            params: {},
            personality: "",
            positivePrompt: "短发少女",
            styleTags: [],
            temperament: "",
          },
        ],
        scriptMarkdown: "# 剧本",
      },
      { approvalMode: "stage", imageWorkflowId: "wf-img", status: "running" },
    );
    await advanceRunLoop(USER, PROJ);
    const row = await readRow();
    const characters = row?.characters;
    assertRecordArray(characters, "characters");
    expect(characters[0]?.portraitUrl).toBe("/api/generated/shot.png");
    expect(normalizeProductionRun(row!.run).characterRefsDone).toBe(true);
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
  });

  it("分镜步：产出 shots（带 index/rev/prompt），停在分镜阶段", async () => {
    completeLLMStructured.mockResolvedValueOnce([
      { sceneHeading: "海边", description: "日景" },
      { description: "特写" },
    ]);
    await seed(
      { scriptMarkdown: "# 剧本", characters: [{ id: "c1" }] },
      { status: "running", approvalMode: "stage" },
    );
    await advanceRunLoop(USER, PROJ);
    const row = await readRow();
    const shots = row?.shots;
    assertRecordArray(shots, "shots");
    expect(shots).toHaveLength(2);
    expect(shots[0]).toMatchObject({
      index: 0,
      prompt: "日景",
      status: "idle",
      rev: 0,
    });
    expect(normalizeProductionRun(row!.run).awaitingStage).toBe("storyboard");
  });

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

  it("自主 run 逐镜生图：镜头带角色 ⇒ 参考图含定妆照（角色一致性在自主链路可达）", async () => {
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

  it("auto 模式：逐镜生图（synthesizeFirstFrame）→ 记 rev 快照 → 已 rendered 则直达 done，不逐步停", async () => {
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 0 }],
        rendered: true, // 生图后规划器直接判 done（避开出片等待分支）
      },
      { status: "running", approvalMode: "auto", imageWorkflowId: "wf-img" },
    );
    await advanceRunLoop(USER, PROJ);
    const row = await readRow();
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
    // 「种子」默认随机：首刷也带一个新的随机 seed（走「种子」对外参数；作者没连种子口则落不下去）。
    const firstArg = synthesizeFirstFrame.mock.calls[0]?.[0];
    if (!isRecord(firstArg)) {
      throw new TypeError("生图参数不是对象");
    }
    const firstSeed = firstArg.seed;
    expect(typeof firstSeed).toBe("number");
    expect(Number.isFinite(firstSeed)).toBe(true);
    const shotRows = row?.shots;
    assertRecordArray(shotRows, "shots");
    const shot = shotRows[0];
    expect(shot).toMatchObject({
      status: "done",
      imageUrl: "/api/generated/shot.png",
    });
    const run = normalizeProductionRun(row!.run);
    expect(run.processedShotRev).toEqual({ a: 0 });
    expect(run.status).toBe("done");
  });

  it("抽卡重生成（rev 比快照新）：出图带一个新的随机 seed", async () => {
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 1 }],
        rendered: true,
      },
      {
        status: "running",
        approvalMode: "auto",
        imageWorkflowId: "wf-img",
        processedShotRev: { a: 0 },
        videoShotRev: { a: 0 }, // 之前处理过 rev0，如今 rev1 → 这是退回后的重出
      },
    );
    await advanceRunLoop(USER, PROJ);
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
    expect(synthesizeFirstFrame.mock.calls[0]![0]).toMatchObject({
      workflowId: "wf-img",
    });
    // 重出走的是「抽卡」：带一个有限数字 seed（具体值随机，只断类型）
    const seedArgSource = synthesizeFirstFrame.mock.calls[0]?.[0];
    if (!isRecord(seedArgSource)) {
      throw new TypeError("生图参数不是对象");
    }
    const seedArg = seedArgSource.seed;
    expect(typeof seedArg).toBe("number");
    expect(Number.isFinite(seedArg)).toBe(true);
  });

  it("生图缺 imageWorkflowId → 该步失败落 failed", async () => {
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p" }],
      },
      { status: "running", approvalMode: "stage" }, // 无 imageWorkflowId
    );
    await advanceRunLoop(USER, PROJ);
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/图类工作流/);
  });

  it("剧本模型空返回 → 落 failed，带可行动原因", async () => {
    completeLLM.mockResolvedValueOnce("");
    await seed({}, { status: "running", approvalMode: "stage" });
    await advanceRunLoop(USER, PROJ);
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/剧本/);
  });

  it("无生产数据行 → 直接返回，不抛", async () => {
    await expect(advanceRunLoop(USER, "no_such")).resolves.toBeUndefined();
    expect(completeLLM).not.toHaveBeenCalled();
  });

  it("同一项目并发 kick 时推进循环不重入", async () => {
    let resolveScript!: (value: string) => void;
    completeLLM.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveScript = resolve;
        }),
    );
    await seed({}, { status: "running", approvalMode: "stage" });
    const first = advanceRunLoop(USER, PROJ);
    const second = advanceRunLoop(USER, PROJ);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(completeLLM).toHaveBeenCalledTimes(1);
    resolveScript("# 生成的剧本");
    await Promise.all([first, second]);
    const row = await readRow();
    expect(row!.scriptMarkdown).toBe("# 生成的剧本");
    expect(
      normalizeProductionRun(row!.run).log.filter((s) => s.kind === "generate_script"),
    ).toHaveLength(1);
  });
});

describe("advanceRunLoop · 自动评审", () => {
  const SCRIPT = "# 剧本";
  /** 剧本质量节点已收口的 run 侧快照（下面两个用例只测逐镜评审，先把剧本指纹对齐）。 */
  const settled = (script: string) => ({
    scriptReviewDigest: scriptDigestOf(script),
    storyboardScriptDigest: scriptDigestOf(script),
  });

  it("评审通过：定稿 reviewedShotRev，不再重出，直达 done", async () => {
    reviewContent.mockResolvedValue({
      pass: true,
      issues: [],
      suggestion: "",
      scoredAt: "t",
    });
    await seed(
      {
        scriptMarkdown: SCRIPT,
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 1, imageUrl: "/x.png" }],
        rendered: true,
      },
      {
        status: "running",
        approvalMode: "auto",
        autoReview: true,
        processedShotRev: { a: 1 },
        videoShotRev: { a: 1 },
        ...settled(SCRIPT),
      },
    );
    await advanceRunLoop(USER, PROJ);
    expect(reviewContent).toHaveBeenCalledWith(USER, PROJ, "shot", "a");
    expect(reviewScript).not.toHaveBeenCalled(); // 剧本指纹已收口，不再触发剧本评审
    expect(synthesizeFirstFrame).not.toHaveBeenCalled(); // 通过 → 不抽卡
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.reviewedShotRev).toEqual({ a: 1 });
    expect(run.status).toBe("done");
  });

  it("评审持续不合格：抽卡重出封顶 REVIEW_MAX_RETRY 后保留、收敛到 done", async () => {
    reviewContent.mockResolvedValue({
      pass: false,
      issues: ["含混"],
      suggestion: "更具体",
      scoredAt: "t",
    });
    await seed(
      {
        scriptMarkdown: SCRIPT,
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 1, imageUrl: "/x.png" }],
        rendered: true,
      },
      {
        status: "running",
        approvalMode: "auto",
        autoReview: true,
        imageWorkflowId: "wf-img",
        processedShotRev: { a: 1 },
        videoShotRev: { a: 1 },
        ...settled(SCRIPT),
      },
    );
    await advanceRunLoop(USER, PROJ);
    // REVIEW_MAX_RETRY=2 → 评审 3 次（fail→抽卡、fail→抽卡、达上限保留），抽卡 2 次。
    expect(reviewContent).toHaveBeenCalledTimes(3);
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(2);
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.reviewAttempts).toEqual({ a: 2 });
    expect(run.reviewedShotRev).toEqual({ a: 3 }); // 第 3 轮 rev 定稿
    expect(run.status).toBe("done");
  });

  it("双裁判（P8-2）：文本过但视觉不过 → 镜头判不合格、抽卡重出直到达上限收敛", async () => {
    // 文本评审明明说「过」，但视觉评审说「崩了」——判不合格的唯一来源是图。
    reviewContent.mockResolvedValue({
      pass: true,
      issues: [],
      suggestion: "",
      scoredAt: "t",
    });
    reviewShotImage.mockResolvedValue({
      pass: false,
      issues: ["手畸"],
      suggestion: "修手",
      scoredAt: "t",
    });
    await seed(
      {
        scriptMarkdown: SCRIPT,
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 1, imageUrl: "/x.png" }],
        rendered: true,
      },
      {
        status: "running",
        approvalMode: "auto",
        autoReview: true,
        imageWorkflowId: "wf-img",
        processedShotRev: { a: 1 },
        videoShotRev: { a: 1 },
        ...settled(SCRIPT),
      },
    );
    await advanceRunLoop(USER, PROJ);
    // 文本全过却仍被反复抽卡 ⇒ 视觉评审是唯一的判不合格轴；达上限后保留、收敛到 done。
    expect(reviewShotImage).toHaveBeenCalled();
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.reviewAttempts).toEqual({ a: 2 });
    expect(run.reviewedShotRev).toEqual({ a: 3 }); // 第 3 轮 rev 定稿
    expect(run.status).toBe("done");
  });
});

describe("advanceRunLoop · 剧本评审闭环（FR-QA-07 ④ · #2478）", () => {
  const SCRIPT = "# 剧本";

  it("未达标 → revise_script → 复评达标：写收口快照、按 pass 收敛", async () => {
    reviewScript
      .mockResolvedValueOnce({
        verdict: {
          pass: false,
          issues: ["高潮缺失"],
          suggestion: "补对峙",
          scoredAt: "t1",
        },
        history: [],
      })
      .mockResolvedValueOnce({
        verdict: {
          pass: true,
          issues: [],
          suggestion: "",
          scoredAt: "t2",
        },
        history: [],
      });
    reviseScript.mockResolvedValue("# 改写后的剧本");
    await seed(
      { scriptMarkdown: SCRIPT },
      {
        status: "running",
        approvalMode: "auto",
        autoReview: true,
      },
    );
    await advanceRunLoop(USER, PROJ);
    expect(reviewScript).toHaveBeenCalledTimes(2); // 首评 + 改写后复评
    expect(reviseScript).toHaveBeenCalledTimes(1);
    const row = await readRow();
    const run = normalizeProductionRun(row!.run);
    expect(run.scriptReviewAttempts).toBe(2);
    expect(run.scriptRevisionPending).toBe(false);
    expect(run.scriptReviewDigest).toBe(scriptDigestOf(SCRIPT)); // 收口快照 = 当前剧本指纹
    // 改写真的写回了剧本列（reviseScript 执行器在真实评审器里落库；这里 mock 掉，
    // 剧本列不变 → 收口快照与指纹一致即可收敛）
    expect(row!.scriptMarkdown).toBe(SCRIPT);
  });

  it("持续不达标：改写轮次封顶 REVIEW_MAX_RETRY 后保留当前版本、不再返工", async () => {
    reviewScript.mockResolvedValue({
      verdict: {
        pass: false,
        issues: ["弱"],
        suggestion: "加强",
        scoredAt: "t",
      },
      history: [],
    });
    reviseScript.mockResolvedValue("# 又一版剧本");
    await seed(
      { scriptMarkdown: SCRIPT },
      {
        status: "running",
        approvalMode: "auto",
        autoReview: true,
      },
    );
    await advanceRunLoop(USER, PROJ);
    // REVIEW_MAX_RETRY=2 → 评审 3 次（fail→改写、fail→改写、达上限保留），改写 2 次。
    expect(reviewScript).toHaveBeenCalledTimes(3);
    expect(reviseScript).toHaveBeenCalledTimes(2);
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.scriptReviewAttempts).toBe(3);
    expect(run.scriptRevisionPending).toBe(false);
    expect(run.scriptReviewDigest).toBe(scriptDigestOf(SCRIPT)); // 达上限：保留并收口
  });

  it("分镜联动：剧本评审收口后指纹落后于分镜快照 → 重排分镜（下游吃到新剧本）", async () => {
    const revised = "# 改写定稿后的剧本";
    reviewScript
      .mockResolvedValueOnce({
        verdict: {
          pass: true,
          issues: [],
          suggestion: "",
          scoredAt: "t1",
        },
        history: [],
      })
      .mockResolvedValueOnce({
        verdict: {
          pass: true,
          issues: [],
          suggestion: "",
          scoredAt: "t2",
        },
        history: [],
      });
    completeLLMStructured.mockResolvedValueOnce([{ description: "日景街拍" }]); // plan_storyboard（新剧本；角色步因已有角色被规划器跳过）
    await seed(
      {
        scriptMarkdown: revised,
        characters: [{ id: "c1" }],
        shots: [{ id: "old", index: 0, prompt: "旧剧本的镜", rev: 0 }],
        rendered: false,
      },
      {
        status: "running",
        approvalMode: "auto",
        autoReview: true,
        storyboardScriptDigest: scriptDigestOf("# 旧剧本"), // 分镜还停在旧版
      },
    );
    await advanceRunLoop(USER, PROJ);
    // 首个动作就是 review_script（指纹 ≠ 收口快照），收口后分镜被重排。
    expect(reviewScript).toHaveBeenCalledTimes(1);
    expect(scriptDigestOf(revised)).not.toBe(scriptDigestOf("# 旧剧本"));
    const row = await readRow();
    const shots = row?.shots;
    assertRecordArray(shots, "shots");
    expect(shots.some((item) => item.id === "old")).toBe(false); // 旧分镜被新剧本的分镜覆盖
    const run = normalizeProductionRun(row!.run);
    expect(run.storyboardScriptDigest).toBe(scriptDigestOf(revised));
  });
});

describe("advanceRunLoop · 用户意图位不被引擎回写（#3893）", () => {
  /** 模拟用户在动作在飞时点 run.pause / run.cancel（直接写 run 列，同路由的无条件写）。 */
  const setUserStatus = (status: "paused" | "cancelled") => async () => {
    const row = await productionRepository.getForUser(USER, PROJ);
    const base = normalizeProductionRun(row?.run);
    await productionRepository.updateRun(USER, PROJ, {
      ...base,
      status,
      updatedAt: new Date().toISOString(),
    });
  };

  it("生图动作执行期间用户取消：引擎收口不把 cancelled 回退成 running/done", async () => {
    synthesizeFirstFrame.mockImplementationOnce(async () => {
      await setUserStatus("cancelled")();
      return { imageUrl: "/api/generated/shot.png", taskId: "task-mock-1" };
    });
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 0 }],
        rendered: true, // 生图后规划器本可判 done：旧实现会把 cancelled 一路覆盖成 done
      },
      { status: "running", approvalMode: "auto", imageWorkflowId: "wf-img" },
    );
    await advanceRunLoop(USER, PROJ);
    expect(normalizeProductionRun((await readRow())!.run).status).toBe("cancelled");
  });

  it("生图动作执行期间用户暂停：引擎收口写被跳过，run 停在 paused", async () => {
    synthesizeFirstFrame.mockImplementationOnce(async () => {
      await setUserStatus("paused")();
      return { imageUrl: "/api/generated/shot.png", taskId: "task-mock-1" };
    });
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 0 }],
        rendered: true,
      },
      { status: "running", approvalMode: "auto", imageWorkflowId: "wf-img" },
    );
    await advanceRunLoop(USER, PROJ);
    expect(normalizeProductionRun((await readRow())!.run).status).toBe("paused");
  });

  it("动作失败与取消相交：取消优先，不落 failed", async () => {
    completeLLM.mockImplementationOnce(async () => {
      await setUserStatus("cancelled")();
      return ""; // 空返回 → 该步失败；旧实现会把 cancelled 覆盖成 failed
    });
    await seed({}, { status: "running", approvalMode: "stage" });
    await advanceRunLoop(USER, PROJ);
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.status).toBe("cancelled");
    expect(run.error ?? null).toBeNull();
  });
});

describe("advanceRunLoop · execFilm 起片恢复（#3962）", () => {
  it("filmStartedAt 已认领但无影片实体：释放认领并失败可重试", async () => {
    const { createFilmFromProject, startFilm } = await import("~/server/film/orchestrator");
    vi.mocked(createFilmFromProject).mockClear();
    vi.mocked(startFilm).mockClear();
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 0, imageUrl: "/x.png" }],
        rendered: false,
      },
      {
        status: "running",
        approvalMode: "auto",
        filmStartedAt: "2026-01-01T00:00:00.000Z",
        videoShotRev: { a: 0 },
      },
    );
    await advanceRunLoop(USER, PROJ);
    expect(createFilmFromProject).not.toHaveBeenCalled();
    expect(startFilm).not.toHaveBeenCalled();
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.filmStartedAt).toBe("");
    expect(run.status).toBe("failed");
    expect(run.error).toContain("未创建影片实体");
  });

  it("filmStartedAt 已认领但影片停在 PARSING：判失败并释放认领", async () => {
    const { filmRepository } = await import("~/lib/core/repository");
    await filmRepository.create({
      userId: USER,
      projectId: PROJ,
      title: "片",
      script: "",
      type: "short_video",
      size: "{}",
      fps: 16,
      framesPerShot: 49,
      subtitleOn: true,
    });
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 0, imageUrl: "/x.png" }],
        rendered: false,
      },
      {
        status: "running",
        approvalMode: "auto",
        filmStartedAt: "2026-01-01T00:00:00.000Z",
        videoShotRev: { a: 0 },
      },
    );
    await advanceRunLoop(USER, PROJ);
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.filmStartedAt).toBe("");
    expect(run.status).toBe("failed");
    expect(run.error).toContain("未进入可恢复生成态");
  });
});

describe("advanceRunLoop · 逐镜视频独立阶段（ISSUE #5211）", () => {
  it("图齐后先起逐镜视频（skipCompose），写回 videoFilmId", async () => {
    const { createFilmFromProject, startFilm } = await import("~/server/film/orchestrator");
    vi.mocked(createFilmFromProject).mockClear();
    vi.mocked(startFilm).mockClear();
    await seed(
      {
        scriptMarkdown: "# S",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 1, imageUrl: "/x.png" }],
        rendered: false,
      },
      { status: "running", approvalMode: "stage", stage: "shots", videoShotRev: {} },
    );
    await advanceRunLoop(USER, PROJ);
    expect(createFilmFromProject).toHaveBeenCalledWith(expect.objectContaining({ shotIds: ["a"] }));
    expect(startFilm).toHaveBeenCalledWith("film-1", { skipCompose: true });
    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.videoFilmId).toBe("film-1");
    expect(run.videoStartedAt).not.toBe("");
  });
});

describe("advanceRunLoop · render_film 等待挂 film 终态（#4223）", () => {
  /** 起片认领已写、影片实体在 GENERATING：规划器每拍都回 render_film 的现场。 */
  async function seedFilmWaiting(): Promise<string> {
    const { filmRepository } = await import("~/lib/core/repository");
    const film = await filmRepository.create({
      userId: USER,
      projectId: PROJ,
      title: "片",
      script: "",
      type: "short_video",
      size: "{}",
      fps: 16,
      framesPerShot: 49,
      subtitleOn: true,
    });
    await filmRepository.claimGenerating(film.id);
    await seed(
      {
        scriptMarkdown: "# 剧本",
        characters: [{ id: "c1" }],
        shots: [{ id: "a", index: 0, prompt: "p", rev: 0, imageUrl: "/x.png" }],
        rendered: false,
      },
      {
        status: "running",
        approvalMode: "auto",
        filmStartedAt: "2026-01-01T00:00:00.000Z",
        videoShotRev: { a: 0 },
      },
    );
    return film.id;
  }

  it("film 长跑超过等待预算：落「成片等待超时」的诚实文案，不再被误判「步数超限」", async () => {
    vi.useFakeTimers();
    try {
      await seedFilmWaiting();
      /* 预算注入 3 拍：第 4 拍等待时超界收口。等待拍不消耗执行步数——若退还原
       * 机制（同池计数），这条用例会在 MAX_TICKS 耗尽后拿到「执行引擎步数超限」。 */
      const loop = advanceRunLoop(USER, PROJ, { filmWaitMaxTicks: 3 });
      await vi.runAllTimersAsync();
      await loop;

      const run = normalizeProductionRun((await readRow())!.run);
      expect(run.status).toBe("failed");
      expect(run.error).toContain("成片等待超时");
      expect(run.error).not.toContain("步数超限");
    } finally {
      vi.useRealTimers();
    }
  });

  it("film 终态 FAILED：run 跟随落 failed 并透传 film 侧原因（等待拍不白耗）", async () => {
    const filmId = await seedFilmWaiting();
    const { filmRepository } = await import("~/lib/core/repository");
    await filmRepository.markFailed(filmId, "镜头 1 生成失败");

    await advanceRunLoop(USER, PROJ, { filmWaitMaxTicks: 3 });

    const run = normalizeProductionRun((await readRow())!.run);
    expect(run.status).toBe("failed");
    expect(run.error).toContain("影片已终止");
  });
});

describe("审批停点：生视频后独立一格（ISSUE #5504）", () => {
  it("render_videos 停在 video，render_film 才停在 render", () => {
    expect(gateStageFor({ kind: "render_videos", shotIds: ["a"] })).toBe("video");
    expect(gateStageFor({ kind: "render_film" })).toBe("render");
  });
});
