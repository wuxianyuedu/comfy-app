/**
 * 工坊 MCP 服务端的**第一批执行者**（此前 17 条工具零执行者）。这扇门供 AI 客户端整幅覆盖草稿的角色卡与分镜并落库。
 * ① 入参形状：`characters` / `shots` 原为 `z.array(z.any())` + `as never` 压进 `Character[]`，`styleTags` 给字符串会到 `buildCharacterPrompt` 的 `.join()` 才炸；现由 `~/lib/workshop/types` 在边界归一拒收。
 * ② 翻译关系（工具调用 → orchestrator 调用）此前无执行者：参数顺序 / sessionId 改错不会有数字动。故走真的 `client.callTool`（内存 transport）—— SDK 校验在 transport 层，直调 handler 会把 `{a: ""}` 原样进 callback，也判不到「拒收时一次都没被调用」。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { asRecord, isPlainRecord, isUnknownArray } from "~/lib/is-record";
import { CATALOG_TOOL_CALLS, MEDIA_REQUIRED_TOOLS } from "./workshop-mcp-catalog-fixtures";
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
  createSession: vi.fn(() => ({ sessionId: "sess_1", projectId: "proj_1" })),
  listSessions: vi.fn(() => [{ id: "sess_1" }]),
  // getSession 的缺席形态（null）也是被测路径，返回类型显式含 null。
  getSession: vi.fn(
    (): {
      characters: Array<unknown>;
      id: string;
      projectId: string;
      shots: Array<unknown>;
    } | null => ({
      id: "sess_1",
      projectId: "proj_1",
      characters: [],
      shots: [],
    }),
  ),
  getWorkshopActivity: vi.fn(() => ({ items: [] })),
  deleteSession: vi.fn(() => true),
  deleteProject: vi.fn(() => true),
  setMeta: vi.fn(() => ({ ok: true })),
  setIdea: vi.fn(() => ({ ok: true })),
  generateScript: vi.fn(() => "# 剧本"),
  setScript: vi.fn(() => ({ ok: true })),
  extractCharacters: vi.fn(() => ({ added: 1, skipped: 0, total: 1 })),
  setCharacters: vi.fn((_id: string, list: Array<unknown>) => {
    seen.characters = list;
    return [{ id: "c1" }];
  }),
  patchCharacter: vi.fn((_id: string, _c: string, _patch: unknown) => ({ id: "c1" })),
  patchShot: vi.fn((_id: string, _shotId: string, _patch: unknown) => ({ id: "s1" })),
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
  startRun: vi.fn(() => ({
    projectId: "p1",
    run: { status: "running" },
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
  mcpCompileContract: vi.fn(
    (): Promise<{
      attempts: number;
      contract?: Record<string, unknown>;
      error?: string;
      issues?: Array<{ message: string; path: string }>;
    }> => Promise.resolve({ attempts: 1, contract: {} }),
  ),
}));

/* 桩必须回一个能 `JSON.stringify` 出字符串的值：`json(undefined)` 会让
 * `text: undefined` 进结果信封，SDK 报的是「Invalid tools/call result」，
 * 那是桩的形状问题而不是被测代码的问题。 */
const saveComfySettings = vi.hoisted(() => vi.fn(() => ({ saved: true })));
const repo = vi.hoisted(() => ({
  projectRepository: { findById: vi.fn(() => ({ id: "proj_1", userId: "user_1" })) },
  productionRepository: {
    getForUser: vi.fn(() => null),
    upsertForUser: vi.fn(() => ({ id: "proj_1" })),
  },
  workflowTemplateRepository: {
    findByIdForUser: vi.fn(() => ({
      id: "wf_img",
      name: "图像工作流",
      taskType: "IMG2IMG",
      enabled: true,
      modes: "[]",
      defaultMode: null,
      rawJson: null,
    })),
  },
}));
vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/server/workshop/comfyui", () => ({ saveComfySettings }));
vi.mock("~/lib/core/repository", () => repo);
vi.mock("~/server/workshop/audio-settings", () => ({
  DEFAULT_BGM_DUCKING: true,
  DEFAULT_BGM_VOLUME: 0.35,
  readAudioSettings: vi.fn(() =>
    Promise.resolve({ bgm: null, subtitles: { language: "zh-CN", on: true, wordLevel: false } }),
  ),
  writeAudioSettings: vi.fn((_id: string, patch: Record<string, unknown>) =>
    Promise.resolve({
      bgm: patch["bgm"] ?? null,
      subtitles: {
        language: "zh-CN",
        on: true,
        wordLevel: false,
        ...asRecord(patch["subtitles"]),
      },
    }),
  ),
}));
/* codefilm 编译器桩复用 orchestrator 对象里的那份：翻译判据统一按「出口调用次数」口径。 */
vi.mock("~/server/codefilm/mcp-compile", () => ({
  mcpCompileContract: orchestrator.mcpCompileContract,
}));

/* 生效表换桩：老口径 "1024x1024" 反解像素档要查生效表 ——
 * 钉在项目默认那份上，判据不随本机 `data/size-presets.json` 的覆盖漂移。 */
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

vi.mock("~/server/workshop/consistency-check", () => ({
  checkSessionConsistency: vi.fn(() => Promise.resolve({})),
}));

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
  ...CATALOG_TOOL_CALLS,
  workshop_create_session: { title: "测试片", idea: "一只猫" },
  workshop_list_sessions: {},
  workshop_get_session: SESSION,
  workshop_set_workflow_defaults: { ...SESSION },
  workshop_delete_session: SESSION,
  workshop_delete_project: { projectId: "proj_1" },
  workshop_set_meta: { ...SESSION, title: "改名" },
  workshop_set_idea: { ...SESSION, idea: "新灵感" },
  workshop_generate_script: SESSION,
  workshop_set_script: { ...SESSION, markdown: "# 剧本" },
  workshop_extract_characters: SESSION,
  workshop_set_characters: {
    ...SESSION,
    characters: [{ id: "c1", name: "阿明", styleTags: "皮克斯" }],
  },
  workshop_patch_character: {
    ...SESSION,
    characterId: "c1",
    patch: { appearance: "黑发" },
  },
  workshop_build_storyboard: SESSION,
  workshop_preview_script_impact: { ...SESSION, markdown: "# 改后的剧本" },
  workshop_apply_script_impact: { ...SESSION, markdown: "# 改后的剧本" },
  workshop_estimate_run: { ...SESSION, localOnly: true },
  workshop_get_run_status: SESSION,
  workshop_check_consistency: SESSION,
  workshop_start_run: SESSION,
  workshop_control_run: { ...SESSION, action: "pause" },
  workshop_review_script: SESSION,
  workshop_revise_script: SESSION,
  workshop_list_script_revisions: SESSION,
  workshop_restore_script_revision: { ...SESSION, revisionId: "rev1" },
  workshop_review_shot: { ...SESSION, shotId: "s1" },
  workshop_review_shot_image: { ...SESSION, shotId: "s1" },
  workshop_review_character: { ...SESSION, characterId: "c1" },
  workshop_autoselect_shot: { ...SESSION, shotId: "s1", taskIds: ["t1", "t2"] },
  workshop_regenerate_shot: { ...SESSION, shotId: "s1", mode: "gacha" },
  workshop_run_pause: SESSION,
  workshop_run_resume: SESSION,
  workshop_run_approve: SESSION,
  workshop_run_cancel: SESSION,
  workshop_run_to_next_stop: SESSION,
  workshop_set_storyboard: { ...SESSION, shots: [{ id: "s1", index: 0 }] },
  workshop_patch_shot: {
    ...SESSION,
    shotId: "s1",
    patch: { description: "新描述" },
  },
  workshop_generate_image: { ...SESSION, shotId: "s1" },
  workshop_get_image: { url: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" },
  workshop_submit_video: { ...SESSION, shotId: "s1" },
  workshop_poll_video: { ...SESSION, shotId: "s1" },
  workshop_compose_final: SESSION,
  workshop_list_voices: SESSION,
  workshop_set_shot_audio: { ...SESSION, shotId: "s1", text: "你好" },
  workshop_upload_audio: { ...SESSION, shotId: "s1", path: "/tmp/a.mp3" },
  workshop_set_bgm: { ...SESSION, preset: "none" },
  workshop_set_subtitles: { ...SESSION, on: true },
  workshop_set_comfy_workflow: { checkpoint: "sd_xl.safetensors" },
  codefilm_generate_contract: { scriptMarkdown: "猫抬头看战舰降临" },
  codefilm_validate_contract: { contract: MIN_CONTRACT },
  codefilm_preview_shots: { contract: MIN_CONTRACT },
  codefilm_start_render: { contract: MIN_CONTRACT, title: "测试片" },
  codefilm_get_status: { filmId: "film1" },
  codefilm_cancel: { renderId: "render1" },
  codefilm_get_film: { filmId: "film1" },
};
/** 纯函数工具：不经服务端出口，判据换成「结果信封里确实有内容」。 */
// oxfmt-ignore
const PURE_TOOLS = new Set(["codefilm_validate_contract", "codefilm_preview_shots", "workshop_get_image", "workshop_check_consistency", "codefilm_start_render", "codefilm_get_status", "codefilm_cancel", "codefilm_get_film"]);

/** 工具名 → 应当被调到的 orchestrator 出口（`compose_final` 之类一对多的按实现取首跳）。 */
const TOOL_TARGETS: Record<string, string> = {
  workshop_create_session: "createSession",
  workshop_list_sessions: "listSessions",
  workshop_get_session: "getSession",
  workshop_set_workflow_defaults: "getSession",
  workshop_get_activity: "getWorkshopActivity",
  workshop_delete_session: "deleteSession",
  workshop_delete_project: "deleteProject",
  workshop_set_meta: "setMeta",
  workshop_set_idea: "setIdea",
  workshop_generate_script: "generateScript",
  workshop_set_script: "setScript",
  workshop_extract_characters: "extractCharacters",
  workshop_set_characters: "setCharacters",
  workshop_patch_character: "patchCharacter",
  workshop_build_storyboard: "buildStoryboard",
  workshop_preview_script_impact: "previewScriptImpact",
  workshop_apply_script_impact: "applyScriptImpact",
  workshop_estimate_run: "estimateRun",
  workshop_get_run_status: "getRunStatus",
  workshop_check_consistency: "getSession",
  workshop_start_run: "startRun",
  workshop_control_run: "controlRun",
  workshop_run_pause: "controlRun",
  workshop_run_resume: "controlRun",
  workshop_run_approve: "controlRun",
  workshop_run_cancel: "controlRun",
  workshop_run_to_next_stop: "startRun",
  workshop_set_storyboard: "setStoryboard",
  workshop_patch_shot: "patchShot",
  workshop_generate_image: "generateImage",
  workshop_submit_video: "submitVideo",
  workshop_poll_video: "pollVideo",
  workshop_compose_final: "composeFinal",
  workshop_set_shot_audio: "getSession",
  workshop_upload_audio: "getSession",
  workshop_set_bgm: "getSession",
  workshop_set_subtitles: "getSession",
  workshop_set_comfy_workflow: "saveComfySettings",
  workshop_review_script: "listSessions",
  workshop_revise_script: "listSessions",
  workshop_list_script_revisions: "listSessions",
  workshop_restore_script_revision: "listSessions",
  workshop_review_shot: "listSessions",
  workshop_review_shot_image: "listSessions",
  workshop_review_character: "listSessions",
  workshop_autoselect_shot: "listSessions",
  workshop_regenerate_shot: "listSessions",
  codefilm_generate_contract: "mcpCompileContract",
  /* 两个纯函数工具没有出口；给一个合法的桩名只为让解析不抛，
   * 它们的期望调用数是 0（见下方断言），故这个桩本轮不会被调到。 */
  codefilm_validate_contract: "listSessions",
  codefilm_preview_shots: "listSessions",
  codefilm_start_render: "listSessions",
  codefilm_get_status: "listSessions",
  codefilm_cancel: "listSessions",
  codefilm_get_film: "listSessions",
  workshop_get_image: "listSessions",
};

async function connect() {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({ schemaGuard: () => undefined });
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
  const content = asRecord(result)?.["content"];
  if (!isUnknownArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      const text = asRecord(part)?.["text"];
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
    expect(names.length).toBe(69);
  });

  it.for(Object.keys(TOOL_CALLS).filter((t) => !MEDIA_REQUIRED_TOOLS.has(t)))(
    "%s 翻译到对应的服务端出口",
    async (tool) => {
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
      const fn =
        target === "saveComfySettings" ? saveComfySettings : pickOrchestratorTarget(target);
      expect(PURE_TOOLS.has(tool) ? 0 : vi.mocked(fn).mock.calls.length).toBe(
        PURE_TOOLS.has(tool) ? 0 : 1,
      );
      expect(textOf(result).length > 0).toBe(true);
    },
  );

  it.for([...MEDIA_REQUIRED_TOOLS])("%s 无媒体执行器时返回可行动错误", async (tool) => {
    resetCalls();
    const result = await client.callTool({
      name: tool,
      arguments: TOOL_CALLS[tool],
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/媒体执行器|执行器未接入/);
  });

  it("set_characters 在边界上归一并补齐字段：单字符串标签收成数组、提示词由服务端重算", async () => {
    resetCalls();
    await client.callTool({
      name: "workshop_set_characters",
      arguments: TOOL_CALLS["workshop_set_characters"],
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

  it("set_characters 省略 id 时由服务端补唯一 id，传已有 id 则保留覆盖语义", async () => {
    resetCalls();
    const payload = {
      ...SESSION,
      characters: [{ name: "甲" }, { name: "乙" }, { id: "char_keep", name: "丙" }],
    };
    const result = await client.callTool({
      name: "workshop_set_characters",
      arguments: payload,
    });
    expect(result.isError).not.toBe(true);
    const firstCall = seen.characters.filter(isPlainRecord);
    expect(firstCall).toHaveLength(3);
    expect(firstCall[0]?.["id"]).toMatch(/^char_/);
    expect(firstCall[1]?.["id"]).toMatch(/^char_/);
    expect(firstCall[0]?.["id"]).not.toBe(firstCall[1]?.["id"]);
    expect(firstCall[2]?.["id"]).toBe("char_keep");

    /* 同一份省略 id 的参数再写一次：新条目必须拿到新 id，不能复用上一轮的 id。 */
    resetCalls();
    await client.callTool({ name: "workshop_set_characters", arguments: payload });
    const secondCall = seen.characters.filter(isPlainRecord);
    expect(secondCall[0]?.["id"]).not.toBe(firstCall[0]?.["id"]);
    expect(secondCall[1]?.["id"]).not.toBe(firstCall[1]?.["id"]);
    expect(secondCall[2]?.["id"]).toBe("char_keep");
  });

  it("set_storyboard 省略 id / index 时自动补唯一 shot id 与 1..N 镜号，显式值保留", async () => {
    resetCalls();
    const result = await client.callTool({
      name: "workshop_set_storyboard",
      arguments: {
        ...SESSION,
        shots: [
          { description: "第一镜" },
          { description: "第二镜" },
          { id: "shot_keep", index: 9, description: "第三镜" },
        ],
      },
    });
    expect(result.isError).not.toBe(true);
    const sent = seen.shots.filter(isPlainRecord);
    expect(sent).toHaveLength(3);
    expect(sent[0]?.["id"]).toMatch(/^shot_/);
    expect(sent[1]?.["id"]).toMatch(/^shot_/);
    expect(sent[0]?.["id"]).not.toBe(sent[1]?.["id"]);
    expect(sent[2]?.["id"]).toBe("shot_keep");
    expect(sent.map((shot) => shot["index"])).toEqual([1, 2, 9]);
  });

  it("set_characters / set_storyboard 的 JSON Schema 写明 id / index 省略语义，描述带最小示例", async () => {
    const listed = await client.listTools();
    const byName = new Map(listed.tools.map((tool) => [tool.name, tool]));
    const charTool = byName.get("workshop_set_characters");
    const shotTool = byName.get("workshop_set_storyboard");
    expect(charTool?.description).toContain("最小可用示例");
    expect(shotTool?.description).toContain("最小可用示例");

    const itemsOf = (schema: unknown, listKey: string) => {
      const properties = isPlainRecord(schema) ? schema["properties"] : undefined;
      const list = isPlainRecord(properties) ? properties[listKey] : undefined;
      return isPlainRecord(list) ? list["items"] : undefined;
    };
    const charItems = itemsOf(charTool?.inputSchema, "characters");
    const shotItems = itemsOf(shotTool?.inputSchema, "shots");
    const charProps = isPlainRecord(charItems) ? charItems["properties"] : undefined;
    const shotProps = isPlainRecord(shotItems) ? shotItems["properties"] : undefined;
    const charId = isPlainRecord(charProps) ? charProps["id"] : undefined;
    const shotId = isPlainRecord(shotProps) ? shotProps["id"] : undefined;
    const shotIndex = isPlainRecord(shotProps) ? shotProps["index"] : undefined;
    expect(typeof (isPlainRecord(charId) ? charId["description"] : "")).toBe("string");
    expect(String(isPlainRecord(charId) ? charId["description"] : "")).toContain("省略");
    expect(String(isPlainRecord(charId) ? charId["description"] : "")).toContain("已有");
    expect(String(isPlainRecord(shotId) ? shotId["description"] : "")).toContain("省略");
    expect(String(isPlainRecord(shotIndex) ? shotIndex["description"] : "")).toContain("1..N");
    const charRequired = isPlainRecord(charItems) ? charItems["required"] : undefined;
    const shotRequired = isPlainRecord(shotItems) ? shotItems["required"] : undefined;
    expect(Array.isArray(charRequired) ? charRequired : []).not.toContain("id");
    expect(Array.isArray(shotRequired) ? shotRequired : []).not.toContain("id");
    expect(Array.isArray(shotRequired) ? shotRequired : []).not.toContain("index");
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
        const shape = JSON.stringify(tool.inputSchema);
        /* JSON Schema 里 `z.any()` 落成真空 schema（`{}`）或 `additionalProperties`
         * 全放的数组；这两形态都意味着「什么都收」。 */
        return /"items":\s*\{\s*\}/.test(shape);
      })
      .map((tool) => tool.name);
    expect(loose).toEqual([]);
  });

  it("codefilm 三个合同层工具失败一律回 { ok:false, error, issues }", async () => {
    resetCalls();
    const invalid = { contract: { broken: true } };
    const validateRes = await client.callTool({
      name: "codefilm_validate_contract",
      arguments: invalid,
    });
    const previewRes = await client.callTool({
      name: "codefilm_preview_shots",
      arguments: invalid,
    });
    orchestrator.mcpCompileContract.mockResolvedValueOnce({
      attempts: 3,
      error: "合同未通过静态 QA",
      issues: [{ message: "时间轴断裂", path: "timeline" }],
    });
    const generateRes = await client.callTool({
      name: "codefilm_generate_contract",
      arguments: { scriptMarkdown: "猫抬头" },
    });
    for (const result of [validateRes, previewRes, generateRes]) {
      const parsed: unknown = JSON.parse(textOf(result));
      if (!isPlainRecord(parsed)) {
        throw new Error("失败信封不是 JSON 对象");
      }
      expect(result.isError).toBe(true);
      expect(Object.keys(parsed).sort()).toEqual(["code", "error", "issues", "ok"]);
      expect(parsed["ok"]).toBe(false);
      expect(typeof parsed["error"]).toBe("string");
      expect(parsed["error"]).not.toBe("");
      expect(typeof parsed["code"]).toBe("string");
      expect(parsed["code"]).not.toBe("");
      expect(Array.isArray(parsed["issues"])).toBe(true);
    }
  });
});
