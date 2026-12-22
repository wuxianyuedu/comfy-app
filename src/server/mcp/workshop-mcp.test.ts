/**
 * 工坊 MCP 服务端的**第一批执行者**（此前 17 条工具零执行者）。这扇门供 AI 客户端整幅覆盖草稿的角色卡与分镜并落库。
 * ① 入参形状：`characters` / `shots` 原为 `z.array(z.any())` + `as never` 压进 `Character[]`，`styleTags` 给字符串会到 `buildCharacterPrompt` 的 `.join()` 才炸；现由 `~/lib/workshop/types` 在边界归一拒收。
 * ② 翻译关系（工具调用 → orchestrator 调用）此前无执行者：参数顺序 / sessionId 改错不会有数字动。故走真的 `client.callTool`（内存 transport）—— SDK 校验在 transport 层，直调 handler 会把 `{a: ""}` 原样进 callback，也判不到「拒收时一次都没被调用」。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { asRecord, isPlainRecord, isUnknownArray } from "~/lib/is-record";

/** orchestrator 的全部出口换成记账用的桩：本文件判的是**翻译**，不是工坊逻辑
 *  （后者另有 `src/server/workshop/orchestrator.test.ts`）。 */
/** 写侧两个出口把收到的实参留一份，断言直接读它 —— 比去索引 `mock.calls[0][1]`
 * （那条类型上是空元组）更好读，也更接近「服务端到底收到了什么」。 */
const seen = vi.hoisted(() => ({
  /* SAFETY: 类型断言已复核 */
  characters: [] as Array<unknown>,
  /* SAFETY: 类型断言已复核 */
  shots: [] as Array<unknown>,
}));

const orchestrator = vi.hoisted(() => ({
  createSession: vi.fn(() => "sess_1"),
  listSessions: vi.fn(() => [{ id: "sess_1" }]),
  // getSession 的缺席形态（null）也是被测路径，返回类型显式含 null。
  getSession: vi.fn(
    (): { characters: Array<unknown>; id: string; shots: Array<unknown> } | null => ({
      id: "sess_1",
      characters: [],
      shots: [],
    }),
  ),
  deleteSession: vi.fn(() => true),
  setMeta: vi.fn(() => ({ ok: true })),
  setIdea: vi.fn(() => ({ ok: true })),
  generateScript: vi.fn(() => "# 剧本"),
  setScript: vi.fn(() => ({ ok: true })),
  extractCharacters: vi.fn(() => ({ added: 1, skipped: 0, total: 1 })),
  setCharacters: vi.fn((_id: string, list: Array<unknown>) => {
    seen.characters = list;
    return [{ id: "c1" }];
  }),
  buildStoryboard: vi.fn(() => ({ shotCount: 1 })),
  previewScriptImpact: vi.fn(() => ({
    replanShotIds: [],
    reimageShotIds: [],
    untouchedShotIds: [],
    tier: "none",
  })),
  applyScriptImpact: vi.fn(() => ({
    replanShotIds: ["s1"],
    reimageShotIds: [],
    untouchedShotIds: [],
    tier: "scene",
  })),
  estimateRun: vi.fn(() => ({
    estimate: { apiCalls: 0, gpuSeconds: 0, unmeasured: ["本机 GPU（无按次成本）"] },
    imageGenerations: 3,
    shotCount: 1,
    videoGenerations: 1,
  })),
  getRunStatus: vi.fn(() => ({
    projectId: "p1",
    run: { status: "idle" },
    action: { kind: "idle" },
  })),
  controlRun: vi.fn((_id: string, verb: string) => ({
    projectId: "p1",
    run: {
      status: verb === "pause" ? "paused" : verb === "cancel" ? "cancelled" : "running",
    },
    action: { kind: "idle" },
    wrote: true,
    engineKick: "unavailable",
  })),
  setStoryboard: vi.fn((_id: string, list: Array<unknown>) => {
    seen.shots = list;
    return [{ id: "s1" }];
  }),
  // 第二实参是服务端侧载荷；声明出来才能从 mock.calls 里类型安全地读它。
  generateImage: vi.fn((_id: string, _payload: { size?: unknown }) => ({ taskId: "t1" })),
  submitVideo: vi.fn(() => ({ clipTaskId: "ct1" })),
  pollVideo: vi.fn(() => ({ status: "done" })),
  composeFinal: vi.fn(() => ({ filmUrl: "/api/generated/f.mp4" })),
  setComfyWorkflow: vi.fn(() => ({ ok: true })),
  /* codefilm 的 MCP 编译器桩（本文件判翻译，合同生成逻辑另有单测）。 */
  mcpCompileContract: vi.fn(() => Promise.resolve({ attempts: 1, contract: {} })),
}));

/* 桩必须回一个能 `JSON.stringify` 出字符串的值：`json(undefined)` 会让
 * `text: undefined` 进结果信封，SDK 报的是「Invalid tools/call result」，
 * 那是桩的形状问题而不是被测代码的问题。 */
const saveComfySettings = vi.hoisted(() => vi.fn(() => ({ saved: true })));

vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/server/workshop/comfyui", () => ({ saveComfySettings }));
/* codefilm 编译器桩复用 orchestrator 对象里的那份：翻译判据统一按「出口调用次数」口径。 */
vi.mock("~/server/codefilm/mcp-compile", () => ({
  mcpCompileContract: orchestrator.mcpCompileContract,
}));

/* 生效表换桩（ISSUE #3972）：老口径 "1024x1024" 反解像素档要查生效表 ——
 * 钉在项目默认那份上，判据不随本机 `data/size-presets.json` 的覆盖漂移。 */
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

const SESSION = { sessionId: "sess_1" };

/** codefilm 校验 / 预览工具的最小合法合同（一镜一角色，时间轴自洽）。 */
const MIN_CONTRACT = {
  meta: { title: "测试片", fps: 24 },
  layout: [{ id: "hero", kind: "character", position: { x: 0, y: 0 } }],
  shots: [
    {
      id: "s1",
      index: 0,
      description: "猫抬头",
      duration: 1,
      characterIds: ["hero"],
      actionBeats: [{ t: 0, actorId: "hero", action: "抬头" }],
    },
  ],
  timeline: { totalFrames: 24, shots: [{ shotId: "s1", startFrame: 0, endFrame: 24 }] },
};

/**
 * 每条工具的最小可用入参。这张表**同时是判据的一部分**（见「17 条都在表里」那条用例）：
 * 新加工具却不写用例 = 红 —— 这正是这一层此前的状态（17 条零执行者）。
 */
const TOOL_CALLS: Record<string, Record<string, unknown>> = {
  workshop_create_session: { title: "测试片", idea: "一只猫" },
  workshop_list_sessions: {},
  workshop_get_session: SESSION,
  workshop_delete_session: SESSION,
  workshop_set_meta: { ...SESSION, title: "改名" },
  workshop_set_idea: { ...SESSION, idea: "新灵感" },
  workshop_generate_script: SESSION,
  workshop_set_script: { ...SESSION, markdown: "# 剧本" },
  workshop_extract_characters: SESSION,
  workshop_set_characters: {
    ...SESSION,
    characters: [{ id: "c1", name: "阿明", styleTags: "皮克斯" }],
  },
  workshop_build_storyboard: SESSION,
  workshop_preview_script_impact: { ...SESSION, markdown: "# 改后的剧本" },
  workshop_apply_script_impact: { ...SESSION, markdown: "# 改后的剧本" },
  workshop_estimate_run: { ...SESSION, localOnly: true },
  workshop_get_run_status: SESSION,
  workshop_run_pause: SESSION,
  workshop_run_resume: SESSION,
  workshop_run_approve: SESSION,
  workshop_run_cancel: SESSION,
  workshop_set_storyboard: {
    ...SESSION,
    shots: [{ id: "s1", index: 0, description: "猫走进雨里" }],
  },
  workshop_generate_image: { ...SESSION, shotId: "s1" },
  workshop_submit_video: { ...SESSION, shotId: "s1" },
  workshop_poll_video: { ...SESSION, shotId: "s1" },
  workshop_compose_final: SESSION,
  workshop_set_comfy_workflow: { checkpoint: "sd_xl.safetensors" },
  codefilm_generate_contract: { scriptMarkdown: "猫抬头看战舰降临" },
  codefilm_validate_contract: { contract: MIN_CONTRACT },
  codefilm_preview_shots: { contract: MIN_CONTRACT },
};

/** 纯函数工具：不经服务端出口，判据换成「结果信封里确实有内容」。 */
const PURE_TOOLS = new Set(["codefilm_validate_contract", "codefilm_preview_shots"]);

/** 工具名 → 应当被调到的 orchestrator 出口（`compose_final` 之类一对多的按实现取首跳）。 */
const TOOL_TARGETS: Record<string, string> = {
  workshop_create_session: "createSession",
  workshop_list_sessions: "listSessions",
  workshop_get_session: "getSession",
  workshop_delete_session: "deleteSession",
  workshop_set_meta: "setMeta",
  workshop_set_idea: "setIdea",
  workshop_generate_script: "generateScript",
  workshop_set_script: "setScript",
  workshop_extract_characters: "extractCharacters",
  workshop_set_characters: "setCharacters",
  workshop_build_storyboard: "buildStoryboard",
  workshop_preview_script_impact: "previewScriptImpact",
  workshop_apply_script_impact: "applyScriptImpact",
  workshop_estimate_run: "estimateRun",
  workshop_get_run_status: "getRunStatus",
  workshop_run_pause: "controlRun",
  workshop_run_resume: "controlRun",
  workshop_run_approve: "controlRun",
  workshop_run_cancel: "controlRun",
  workshop_set_storyboard: "setStoryboard",
  workshop_generate_image: "generateImage",
  workshop_submit_video: "submitVideo",
  workshop_poll_video: "pollVideo",
  workshop_compose_final: "composeFinal",
  workshop_set_comfy_workflow: "saveComfySettings",
  codefilm_generate_contract: "mcpCompileContract",
  /* 两个纯函数工具没有出口；给一个合法的桩名只为让解析不抛，
   * 它们的期望调用数是 0（见下方断言），故这个桩本轮不会被调到。 */
  codefilm_validate_contract: "listSessions",
  codefilm_preview_shots: "listSessions",
};

async function connect() {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "gate-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, server };
}

function resetCalls(): void {
  for (const fn of Object.values({ ...orchestrator, saveComfySettings })) {
    fn.mockClear();
  }
}

/** 目标名来自字符串表：先确认它真是 orchestrator 的键再索引（不用断言）。 */
function isOrchestratorTarget(v: unknown): v is keyof typeof orchestrator {
  return typeof v === "string" && Object.hasOwn(orchestrator, v);
}

/** 目标名不在表里就是用例假设错了，当场红，不要静默拿到 undefined。 */
function pickOrchestratorTarget(v: unknown) {
  if (!isOrchestratorTarget(v)) {
    throw new Error(`工具目标不是 orchestrator 出口：${String(v)}`);
  }
  return orchestrator[v];
}

/** MCP 的失败是**结果**（isError）而不是抛异常，取回文本便于断言与排错。 */
function textOf(result: unknown): string {
  const content = asRecord(result)?.content;
  if (!isUnknownArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      const text = asRecord(part)?.text;
      return typeof text === "string" ? text : "";
    })
    .join("\n");
}

describe("工坊 MCP 工具面", () => {
  let client: Client;

  beforeAll(async () => {
    ({ client } = await connect());
  });

  it("注册的工具与测试表逐字一致（新工具不写用例就红）", async () => {
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    expect(names).toEqual(Object.keys(TOOL_CALLS).sort());
    /* 扫描面非空：表被清空时「两边都空」也长得像「都对上了」。 */
    expect(names.length).toBe(28);
  });

  it.for(Object.keys(TOOL_CALLS))("%s 翻译到对应的服务端出口", async (tool) => {
    resetCalls();
    const result = await client.callTool({
      name: tool,
      arguments: TOOL_CALLS[tool],
    });
    /* 判 `isError` 而不是匹配文案：MCP 的失败就标在信封上，读文案会把
     * 「工具报错」与「用例假设错了」混成一团（这条断言把实际文本带进失败信息）。 */
    expect(result.isError, textOf(result)).toBeFalsy();
    /* 有服务端出口的工具查「恰好调用一次」；两个纯函数工具（校验 / 预览）没有
     * 可记账出口，改查结果信封非空。两条断言都无条件，避免条件 expect。 */
    const target = TOOL_TARGETS[tool];
    const fn = target === "saveComfySettings" ? saveComfySettings : pickOrchestratorTarget(target);
    expect(PURE_TOOLS.has(tool) ? 0 : vi.mocked(fn).mock.calls.length).toBe(
      PURE_TOOLS.has(tool) ? 0 : 1,
    );
    expect(textOf(result).length > 0).toBe(true);
  });

  it("set_characters 在边界上归一并补齐字段：单字符串标签收成数组、提示词由服务端重算", async () => {
    resetCalls();
    await client.callTool({
      name: "workshop_set_characters",
      arguments: TOOL_CALLS.workshop_set_characters,
    });
    expect(orchestrator.setCharacters).toHaveBeenCalledWith("sess_1", [
      expect.objectContaining({
        id: "c1",
        name: "阿明",
        /* 模型写成 "皮克斯" 也得当成一条标签，而不是走到 prompt-builder 才 TypeError */
        styleTags: ["皮克斯"],
        /* 输入里没有的必填文本被补成空串（下游无条件读取它们），
         * 而提示词是空串占位 —— 服务端 `rebuildCharacterPrompts` 会重算，
         * 外部传什么都不信。 */
        ageGender: "",
        params: {},
        positivePrompt: "",
      }),
    ]);
  });

  it("set_storyboard 兜住景别与可选枚举：脏景别落默认档，认不出的可选枚举当没给", async () => {
    resetCalls();
    await client.callTool({
      name: "workshop_set_storyboard",
      arguments: {
        ...SESSION,
        shots: [
          {
            id: "s1",
            index: 0,
            shotType: "特写",
            motion: "hyper",
          },
        ],
      },
    });
    // seen.shots 来自未知的入参列表：先确认是数组，再逐条收成普通记录。
    const shots = isUnknownArray(seen.shots) ? seen.shots.filter(isPlainRecord) : [];
    expect(shots).toEqual([
      expect.objectContaining({
        id: "s1",
        /* 景别走 `normalizeShotType`：脏值落默认档，而不是原样落库。 */
        shotType: "medium",
        /* 必填枚举严格（在 JSON Schema 里可见，脏值走拒收那一档，见下面一条）；
         * 可选枚举认不出 ⇒ 当没给，而不是把 "hyper" 写进草稿。 */
        status: "idle",
        prompt: "",
      }),
    ]);
    expect(shots[0]).not.toHaveProperty("motion", "hyper");
    expect(orchestrator.setStoryboard).toHaveBeenCalledWith("sess_1", shots);
    /* 判「落库的那一份里没有脏值」而不是判键在不在：transform 把认不出的可选枚举
     * 归成 `undefined`，`JSON.stringify` 会丢掉它 —— 这才是持久化层的真实形状。 */
    expect(JSON.stringify(shots)).not.toContain("hyper");
  });

  it("缺 name 的角色卡被拒收，且**一次都没落到服务端**", async () => {
    resetCalls();
    const result = await client.callTool({
      name: "workshop_set_characters",
      arguments: { ...SESSION, characters: [{ id: "c9" }] },
    });
    expect(orchestrator.setCharacters).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it("shots 给成对象而不是数组同样被拒收（`z.array(z.any())` 时这是能直接落库的形状）", async () => {
    resetCalls();
    const result = await client.callTool({
      name: "workshop_set_storyboard",
      arguments: { ...SESSION, shots: { id: "s1" } },
    });
    expect(orchestrator.setStoryboard).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  /** 必填枚举 = 严格档：与上面「可选枚举当没给」是刻意分开的两种处理，
   *  边界拒收比把 `"nonsense"` 写进草稿再让界面渲染出一个不存在的状态好得多。 */
  it("必填枚举给脏值走边界拒收（status 不是可选字段，不兜默认）", async () => {
    resetCalls();
    const result = await client.callTool({
      name: "workshop_set_storyboard",
      arguments: {
        ...SESSION,
        shots: [{ id: "s1", index: 0, status: "nonsense" }],
      },
    });
    expect(orchestrator.setStoryboard).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it("generate_image 的尺寸两种表达都归一成同一个 SizeSpec，一个都不给时传 undefined", async () => {
    resetCalls();
    await client.callTool({
      name: "workshop_generate_image",
      arguments: { ...SESSION, shotId: "s1", size: "1024x1024" },
    });
    const oldStyle = payloadOf();
    resetCalls();
    await client.callTool({
      name: "workshop_generate_image",
      arguments: { ...SESSION, shotId: "s1", ratio: "1:1", clarity: "1k" },
    });
    const modern = payloadOf();
    /* 判的是「两种表达等价」这条**语义**（老口径 `"1024x1024"` 必须换算成与新口径
     * 同一个 SizeSpec，AI 客户端仍会这么写），而不是去钉某个像素值 ——
     * 把 `{width: 1024}` 写进断言就是照实现抄期望（§11.2.1「用例的期望值要从语义推，不能从实现抄」）。 */
    expect(oldStyle.size).toBeDefined();
    expect(oldStyle.size).toEqual(modern.size);

    resetCalls();
    await client.callTool({
      name: "workshop_generate_image",
      arguments: { ...SESSION, shotId: "s1" },
    });
    /* 一个都没给 ⇒ 传 undefined，让各通道走自己的默认档（不是传一个猜测的尺寸）。 */
    expect(payloadOf().size).toBeUndefined();
  });

  /** 最近一次 `generateImage` 收到的第二个实参（服务端侧真正看到的载荷）。 */
  function payloadOf(): { size?: unknown } {
    const calls = orchestrator.generateImage.mock.calls;
    return calls.at(-1)?.[1] ?? {};
  }

  it("get_session 遇到「库里没有这一行」时给的是可读错误，而不是一个 null 载荷", async () => {
    resetCalls();
    orchestrator.getSession.mockResolvedValueOnce(null);
    const result = await client.callTool({
      name: "workshop_get_session",
      arguments: SESSION,
    });
    expect(result.isError).toBe(true);
    /* 错误文案点名 sessionId：MCP 客户端拿着它才知道是哪一个会话没了。 */
    expect(textOf(result)).toContain("sess_1");
  });

  it("写侧工具的入参 schema 里不再出现任意 JSON（z.any 族的形状判据）", async () => {
    const listed = await client.listTools();
    const loose = listed.tools
      .filter((tool) => {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        const shape = JSON.stringify(tool.inputSchema ?? {});
        /* JSON Schema 里 `z.any()` 落成真空 schema（`{}`）或 `additionalProperties`
         * 全放的数组；这两形态都意味着「什么都收」。 */
        return /"items":\s*\{\s*\}/.test(shape);
      })
      .map((tool) => tool.name);
    expect(loose).toEqual([]);
  });

  it("注入媒体执行器时，生图/合成走提交即回（submitShotImage/submitCompose），poll_task 有界等待", async () => {
    resetCalls();
    let pollCalls = 0;
    let pollMode: "flip" | "running" = "flip";
    const media = {
      submitShotImage: vi.fn(() =>
        Promise.resolve({ status: "submitted" as const, taskId: "task-1" }),
      ),
      /* 接口要求全量在场：阻塞版（UI 的 tRPC 面用）在 MCP 工具面已不被调到，
       * 存根只为满足 WorkshopMediaExecutor 形状。 */
      renderShotImage: vi.fn(() =>
        Promise.resolve({
          status: "succeeded" as const,
          imageUrl: "http://img/app.png",
          taskId: "task-1",
        }),
      ),
      renderShotVideo: vi.fn(() =>
        Promise.resolve({ status: "submitted" as const, taskId: "task-v1" }),
      ),
      submitCompose: vi.fn(() =>
        Promise.resolve({ status: "submitted" as const, taskId: "compose:sess_1" }),
      ),
      compose: vi.fn(() =>
        Promise.resolve({ status: "succeeded" as const, planPath: "/tmp/plan.json" }),
      ),
      getVideoStatus: vi.fn(() =>
        Promise.resolve({
          taskId: "task-v1",
          status: "running" as const,
          pending: true,
        }),
      ),
      getTaskStatus: vi.fn(() => {
        pollCalls += 1;
        return Promise.resolve(
          pollMode === "running" || pollCalls === 1
            ? ({ taskId: "task-1", status: "running", progress: 10 } as const)
            : ({
                taskId: "task-1",
                status: "succeeded",
                imageUrl: "/api/generated/a.png",
              } as const),
        );
      }),
      cancelTask: vi.fn(() => Promise.resolve({ cancelled: true })),
    };
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ media });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const local = new Client({ name: "media-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), local.connect(clientSide)]);

    const img = await local.callTool({
      name: "workshop_generate_image",
      arguments: { ...SESSION, shotId: "s1", workflowId: "wf-1" },
    });
    expect(img.isError, textOf(img)).toBeFalsy();
    expect(media.submitShotImage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "sess_1", shotId: "s1", workflowId: "wf-1" }),
    );
    /* 回包带 taskId 与「别在本次调用里等出图」的指引（ISSUE 7032）。 */
    const imgText = textOf(img);
    expect(imgText).toContain("task-1");
    expect(imgText).toContain("workshop_poll_task");
    expect(orchestrator.generateImage).not.toHaveBeenCalled();

    const vid = await local.callTool({
      name: "workshop_submit_video",
      arguments: { ...SESSION, shotId: "s1" },
    });
    expect(vid.isError, textOf(vid)).toBeFalsy();
    expect(media.renderShotVideo).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "sess_1", shotId: "s1" }),
    );
    expect(orchestrator.submitVideo).not.toHaveBeenCalled();

    const comp = await local.callTool({
      name: "workshop_compose_final",
      arguments: { ...SESSION },
    });
    expect(comp.isError, textOf(comp)).toBeFalsy();
    expect(media.submitCompose).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "sess_1" }),
    );
    expect(orchestrator.composeFinal).not.toHaveBeenCalled();
    expect(textOf(comp)).toContain("compose:sess_1");

    /* poll_task：首轮 running、次轮 succeeded ⇒ 返回成功（不是 pending）。 */
    const done = await local.callTool({
      name: "workshop_poll_task",
      arguments: { ...SESSION, taskId: "task-1", waitSeconds: 5 },
    });
    expect(done.isError, textOf(done)).toBeFalsy();
    expect(media.getTaskStatus).toHaveBeenCalledWith("task-1");
    expect(textOf(done)).toContain("succeeded");
    expect(textOf(done)).not.toContain("仍在进行");

    /* poll_task：一直 running ⇒ 到点回 pending + 进度，**超时不折成失败**。 */
    pollMode = "running";
    const pending = await local.callTool({
      name: "workshop_poll_task",
      arguments: { ...SESSION, taskId: "task-1", waitSeconds: 1 },
    });
    expect(pending.isError, textOf(pending)).toBeFalsy();
    expect(textOf(pending)).toContain("running");
    expect(textOf(pending)).toContain("仍在进行");
  });

  it("没注入媒体执行器时，poll_task 不注册（降级直投面没有统一句柄可等）", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const local = new Client({ name: "no-media-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), local.connect(clientSide)]);
    const listed = await local.listTools();
    const names = listed.tools.map((tool) => tool.name);
    expect(names).toContain("workshop_generate_image");
    expect(names).not.toContain("workshop_poll_task");
    expect(names).not.toContain("workshop_cancel_task");
  });
});
