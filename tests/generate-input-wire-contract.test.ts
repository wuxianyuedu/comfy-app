/**
 * 画布载荷 ↔ `generate.generate` 入参判据（台账 E4 第四格）。漂移面是两处 `as GenerateInput`：
 * 客户端对线上形状一无所知，少必填键 / 发已弃旧字段都到服务端才炸。四件事：真构造形落 `params`，不造
 * 夹具；缺 `workflow` 时 router 与预检同拒；读回载荷再判仍过且能真建任务；旧形状报中文而非 zod 原文。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "~/lib/core/logger";
import type * as AppRuntimeLogModule from "~/lib/log/app-runtime-log";

import { buildCanvasGeneratePayload } from "~/components/studio/project-canvas/CanvasNode/generate-payload";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import { defaultData } from "~/lib/project-canvas/canvas-types";
import { generateInputSchema, parseGenerateInput } from "~/lib/workflow/workflow-generate-input";
import { createCallerFactory } from "~/server/api/trpc";
import { generateRouter } from "~/server/api/routers/generate";
import { getTestDb, seedUser, seedWorkflowTemplate } from "./helpers/test-db";
import { errorEnvelope, makeCtx } from "./helpers/trpc";
import { throughJsonWire } from "./helpers/wire-contract";

/* mock 边界的**实现体**在 `./helpers/wire-mock-boundary`（与同族那四份共用一份），
 * 这里只留 `vi.mock` 的声明 —— 声明必须留在本文件顶层（vitest 把它 hoist 到 import
 * 之前），而工厂里只能 dynamic import 那个 helper（静态 import 的绑定在这会踩 TDZ，
 * 实测报 `Cannot access '__vi_import_N__' before initialization`）。
 * 里程碑日志那块的临时目录名按文件给（不再需要 `vi.hoisted`：路径落在工厂里算）。 */
vi.mock("~/lib/log/app-runtime-log", async (importOriginal) => {
  const { runtimeLogMockBoundary } = await import("./helpers/wire-mock-boundary");
  return runtimeLogMockBoundary(
    await importOriginal<typeof AppRuntimeLogModule>(),
    "generate-input-contract",
  );
});
vi.mock("~/server/db", async () => {
  const { dbMockBoundary } = await import("./helpers/wire-mock-boundary");
  return dbMockBoundary();
});
vi.mock("~/server/better-auth", async () => {
  const { sessionMockBoundary } = await import("./helpers/wire-mock-boundary");
  return sessionMockBoundary();
});
vi.mock("~/lib/core/logger", async (importOriginal) => {
  const { loggerMockBoundary } = await import("./helpers/wire-mock-boundary");
  return loggerMockBoundary(await importOriginal<typeof LoggerModule>());
});
vi.mock("~/lib/comfyui/executor-continuation", async () => {
  const { continuationMockBoundary } = await import("./helpers/wire-mock-boundary");
  return continuationMockBoundary(vi.fn());
});

const createCaller = createCallerFactory(generateRouter);
const tdb = getTestDb();

const WORKFLOW_ID = "wf-canvas";

/** 作者勾选的两个对外口（`ioKey` 的形态与线上真实一致：`<节点>::<种类>::<端口>`）。 */
const WF_IO: WorkflowIOMap = {
  "1::widget::text": {
    direction: "input",
    kind: "widget",
    nodeId: "1",
    name: "text",
    label: "提示词",
  },
  "1::widget::seed": {
    direction: "input",
    kind: "widget",
    nodeId: "1",
    name: "seed",
  },
};

/** 画布上一个「选了工作流、填了参数、上游还有一张图」的节点。 */
function canvasNode(over: Partial<CanvasNodeData> = {}): CanvasNodeData {
  return {
    ...defaultData("workflow"),
    workflowId: WORKFLOW_ID,
    workflowInputs: { "1::widget::text": "一只猫", "1::widget::seed": 7 },
    seedModes: { "1::widget::seed": "random" },
    inputImage: "up.png",
    ...over,
  };
}

/** 走完整构造（节点数据 → 入参），不做任何提交。 */
function canvasPayload(over: Partial<CanvasNodeData> = {}) {
  return buildCanvasGeneratePayload({
    d: canvasNode(over),
    wfIO: WF_IO,
    projectId: "proj-1",
  });
}

/** 构造 + 交给真 router。 */
async function submitCanvas(over: Partial<CanvasNodeData> = {}) {
  const input = canvasPayload(over);
  return { input, res: await createCaller(makeCtx()).generate(input) };
}

/** 取任务行的 `params` 列，过一次 JSON（库里它是 JSON 文本：值为 `undefined`
 *  的键在文本里根本不存在 —— 拿进程内那个对象测，测的是「写进去什么就读出什么」
 *  这句废话，而不是线上那份形状）。 */
function storedParams(taskId: string): unknown {
  const row = tdb.$tables.tasks.find((task) => task["id"] === taskId);
  return throughJsonWire<unknown>(row?.["params"]);
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  seedWorkflowTemplate(tdb, {
    id: WORKFLOW_ID,
    userId: "user-a",
    name: "画布生图",
    taskType: "T2I",
    rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
  });
});

describe("画布载荷 ⇄ generate 的入参判据", () => {
  it("画布构造出的那一形被真 router 收下，并原样落进 params 列", async () => {
    const { input, res } = await submitCanvas();
    expect(typeof res.taskId).toBe("string");
    /* 构造出的形状本身就过判据（这一步还不经过传输，先把「客户端以为的合法」钉住）。 */
    expect(generateInputSchema.safeParse(input).success).toBe(true);

    const stored = throughJsonWire<Record<string, unknown>>(storedParams(res.taskId));
    expect(stored["workflow"]).toBe(WORKFLOW_ID);
    expect(stored["inputImage"]).toBe("up.png");
    expect(stored["projectId"]).toBe("proj-1");
    expect(stored["referenceImages"]).toEqual(["up.png"]);
    expect(stored["workflowInputs"]).toEqual([
      { nodeId: "1", name: "text", value: "一只猫" },
      { nodeId: "1", name: "seed", value: 7 },
      /* 种子的「生成后控制」必须并进同一数组：单独下发会被入参判据剥掉，
       * 表现是「选了 random 却永远固定同一个种子」。前端词表 random →
       * ComfyUI 词表 randomize 的换算也在构造这一步完成。 */
      { nodeId: "1", name: "control_after_generate", value: "randomize" },
    ]);
  });

  it("缺必填 `workflow`：router 与客户端预检按同一份 schema 同拒", async () => {
    /* 画布上「还没选工作流」时 `runGenerate` 自己会先拦一句，但那是**界面**的 guard；
     * 撤掉它这条通路不能裸奔 —— 拒的信号必须来自 schema，而不是来自 guard。 */
    const node = canvasNode();
    delete node.workflowId;
    const input = buildCanvasGeneratePayload({ d: node, wfIO: WF_IO, projectId: "proj-1" });
    expect(input.workflow).toBe("");
    expect(generateInputSchema.safeParse(input).success).toBe(false);
    /* 逐维比而不是 `toEqual({ok:false, message: expect.stringContaining(…)})`：
     * 后者让 `message` 那格退化成 `any`，而这一条判的正是「文案里点名了缺哪一列」。 */
    const rejected = parseGenerateInput(input);
    expect(rejected.ok).toBe(false);
    if (rejected.ok) {
      throw new Error("这一形必须被拒");
    }
    expect(rejected.message).toContain("缺少要执行的工作流");
    /* 码与文案两维一起取（`errorEnvelope` 的理由就在这里：只比消息的话，
     * 「参数不对」与「工作流不存在」可以是同一句）。 */
    const envelope = await errorEnvelope(createCaller(makeCtx()).generate(input));
    expect(envelope.code).toBe("BAD_REQUEST");
    expect(envelope.message).toContain("缺少要执行的工作流");
    expect(tdb.$tables.tasks).toHaveLength(0);
  });

  it("从库里翻出来的载荷再判一次仍然过，第二次真建得出任务", async () => {
    const { res } = await submitCanvas();
    const parsed = parseGenerateInput(storedParams(res.taskId));
    if (!parsed.ok) {
      throw new Error(`预检意外失败：${parsed.message}`);
    }
    const again = await createCaller(makeCtx()).generate(parsed.input);
    expect(typeof again.taskId).toBe("string");
    /* 两次的载荷只差归属之外的部分：幂等判的是「同形状再过一次」，不是「大概能过」。 */
    expect(throughJsonWire<Record<string, unknown>>(storedParams(again.taskId))["workflow"]).toBe(
      WORKFLOW_ID,
    );
  });

  it("重绘 / 放大的追溯载荷（parentId）被 router 收下并落到任务行", async () => {
    const input = {
      workflow: WORKFLOW_ID,
      prompt: "重绘",
      referenceImages: ["origin.png", "mask.png"],
      projectId: "proj-1",
      parentId: "task-old",
    };
    const res = await createCaller(makeCtx()).generate(input);
    const row = tdb.$tables.tasks.find((task) => task["id"] === res.taskId)!;
    expect(row["parentId"]).toBe("task-old");
    expect(row["shotId"] ?? null).toBeNull();
  });

  it("旧形状被拒时给的是能读的中文，不是 zod 的英文原文", () => {
    /* `workflowInputs` 在历史行里有过写成对象的（库里那一列是自由 JSON 文本）。
     * 过去的表现是服务端 BAD_REQUEST 的 flatten 原文（`Expected array, received
     * object`）直接进错误面板 —— 用户分不清是「我配的参数不对」还是「这条记录老了」。 */
    const parsed = parseGenerateInput({
      workflow: WORKFLOW_ID,
      workflowInputs: { "1::widget::text": "一只猫" },
    });
    if (parsed.ok) {
      throw new Error("这一形必须被拒");
    }
    expect(parsed.message).toContain("workflowInputs");
    expect(parsed.message).toContain("没有发出去");
    /* 出路要落在用户做得出的动作上，而不只是「参数错误」。 */
    expect(parsed.message).toContain("重新配置参数");
  });

  it("三层 `paramMap`（`source.mode:<模式>`）仍然收 —— 那一列的权威形状只有一份", () => {
    /* 这一列此前在入参上写作 `z.record(z.string(), z.string())`（一层 key → string），
     * 表达不了库里真实的按模式归拢的三层结构。它复用的是
     * `~/lib/workflow/workflow-param-map` 那一份权威 schema；判它**在入参通路上也生效**，
     * 才挡得住「有人在 generate 这边又收窄一次」。 */
    const paramMap = {
      source: { "mode:T2I": { "1::widget::text": "1::widget::text" } },
      positiveNode: "历史命名空间，原样保留",
    };
    const parsed = parseGenerateInput({
      workflow: WORKFLOW_ID,
      workflowInputs: [{ nodeId: "1", name: "text", value: "一只猫" }],
      paramMap,
    });
    if (!parsed.ok) {
      throw new Error(`不该被拒：${parsed.message}`);
    }
    expect(parsed.input.paramMap).toEqual(paramMap);
  });

  it("工作流内置的超长提示词（>2000 字符）也收（#4633 反馈：预填默认值曾被 2000 上限拦成生成出错）", () => {
    /* 测试页 / 错误重试会把工作流在 IO 面板配置的内置提示词原样带进 prompt；
     * 那类文本可以远超 2000 字符。字段在任务行只作标题与历史来源（参数真值走
     * workflowInputs），上限放宽到 20_000，长默认值不再被拦成 too_big。 */
    const parsed = parseGenerateInput({
      workflow: WORKFLOW_ID,
      prompt: "长".repeat(20_000),
      negative: "长".repeat(20_000),
    });
    if (!parsed.ok) {
      throw new Error(`不该被拒：${parsed.message}`);
    }
    expect(parsed.input.prompt).toHaveLength(20_000);
  });
});
