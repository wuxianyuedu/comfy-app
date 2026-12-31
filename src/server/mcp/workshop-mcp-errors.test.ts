/* sequential-await: 关闭连接须先客户端后服务端，避免传输悬挂 */
/**
 * 三族 MCP 工具失败统一出口的判据。
 *
 * ① 抛错族（DrizzleQueryError）回到底层 cause、抹掉 SQL / 绑定参数、带稳定 code 并落日志；
 * ② 媒体族 failed 载荷与批量 failed 项统一 isError: true 且保留原字段与执行器原文；
 * ③ codefilm 族 ok:false 保留 issues 等字段并补 code；
 * ④ SDK 入参校验失败也走同一 JSON 信封。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isPlainRecord, asRecord, isUnknownArray } from "~/lib/is-record";
import { normalizeProductionRun } from "~/lib/production/run-types";
import type { CodeFilmExecutor, CodeFilmStatusResult } from "./codefilm-executor";
import type { WorkshopMediaExecutor } from "./media-executor";

const log = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("~/lib/core/logger", () => ({ logger: log }));

const orchestrator = vi.hoisted(() => ({
  readProjectWorkflowDefaultsByProjectId: vi.fn(() => ({
    imageWorkflowId: "",
    videoWorkflowId: "",
    lipSyncWorkflowId: "",
    ttsWorkflowId: "",
  })),
  getProjectOwnerByProjectId: vi.fn(() => ({ id: "proj_1", name: "P", userId: "u1" })),
  getOwnedWorkflowTemplateById: vi.fn(async () => ({
    id: "wf_img",
    name: "出图流",
    taskType: "T2I",
  })),
  upsertProjectWorkflowDefaultsByProjectId: vi.fn(() => undefined),

  buildStoryboard: vi.fn(),
  generateScript: vi.fn(),
  getSession: vi.fn(),
  setScript: vi.fn(),
}));
vi.mock("~/server/workshop/orchestrator", () => orchestrator);

vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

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

function jsonOf(result: unknown): Record<string, unknown> {
  const parsed: unknown = JSON.parse(textOf(result));
  if (!isPlainRecord(parsed)) {
    throw new Error("工具回包不是 JSON 对象");
  }
  return parsed;
}

function makeMedia(overrides: Partial<WorkshopMediaExecutor> = {}): WorkshopMediaExecutor {
  const base: WorkshopMediaExecutor = {
    autoselectShot: vi.fn(() => Promise.resolve({ candidates: [] })),
    cancelTask: vi.fn(() => Promise.resolve({ cancelled: true })),
    compose: vi.fn(() => Promise.resolve({ status: "succeeded" as const })),
    getTaskStatus: vi.fn((taskId: string) =>
      Promise.resolve({ status: "succeeded" as const, taskId }),
    ),
    getVideoStatus: vi.fn(({ shotId }: { sessionId: string; shotId: string }) =>
      Promise.resolve({ shotId, status: "succeeded" as const, taskId: "v1" }),
    ),
    regenerateShot: vi.fn(() => Promise.resolve({ ok: true })),
    renderShotImage: vi.fn(() =>
      Promise.resolve({ imageUrl: "http://img/x.png", status: "succeeded" as const }),
    ),
    renderShotVideo: vi.fn(() => Promise.resolve({ status: "submitted" as const, taskId: "v1" })),
    reviewCharacter: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
    reviewScript: vi.fn(() => Promise.resolve({ history: [], verdict: { pass: true } })),
    reviewShot: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
    reviewShotImageReview: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
    reviseScript: vi.fn(() => Promise.resolve({ markdown: "" })),
    startRun: vi.fn(() =>
      Promise.resolve({
        action: { kind: "idle" as const },
        engineKick: "unavailable" as const,
        projectId: "p1",
        run: normalizeProductionRun(null),
        wrote: true,
      }),
    ),
    submitCompose: vi.fn(() => Promise.resolve({ status: "submitted" as const, taskId: "c1" })),
    submitShotImage: vi.fn(() => Promise.resolve({ status: "submitted" as const, taskId: "t1" })),
  };
  return { ...base, ...overrides };
}

const NOT_FOUND_STATUS: CodeFilmStatusResult = {
  error: "代码成片执行失败：代码成片不存在",
  filmId: "missing-film",
  finalVideo: null,
  issues: [],
  ok: false,
  outcome: "failed",
  path: null,
  pending: false,
  shots: [],
  status: "failed",
  timedOut: false,
  title: "",
};

function makeCodefilm(overrides: Partial<CodeFilmExecutor> = {}): CodeFilmExecutor {
  const base: CodeFilmExecutor = {
    cancel: vi.fn(() =>
      Promise.resolve({ cancelled: true, cancelledRenderIds: [], ok: true as const }),
    ),
    getFilm: vi.fn(() =>
      Promise.resolve({
        filmId: "f1",
        finalVideo: null,
        ok: true as const,
        path: null,
        shots: [],
        title: "测试片",
        updatedAt: "",
        version: 1,
      }),
    ),
    getStatus: vi.fn(() => Promise.resolve(NOT_FOUND_STATUS)),
    startRender: vi.fn(() =>
      Promise.resolve({
        filmId: "f1",
        ok: true as const,
        shots: [],
        status: "pending" as const,
        title: "测试片",
      }),
    ),
  };
  return { ...base, ...overrides };
}

type Connection = { client: Client; server: { close: () => Promise<void> } };
const openConnections: Array<Connection> = [];

async function connect(options: {
  codefilm?: CodeFilmExecutor;
  media?: WorkshopMediaExecutor;
  schemaGuard?: () => void | Promise<void>;
}): Promise<Client> {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({
    ...(options.codefilm === undefined ? {} : { codefilm: options.codefilm }),
    ...(options.media === undefined ? {} : { media: options.media }),
    schemaGuard: options.schemaGuard ?? (() => undefined),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "mcp-error-envelope-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  openConnections.push({ client, server });
  return client;
}

describe("工坊 MCP 工具错误出口", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    orchestrator.getSession.mockResolvedValue(null);
  });

  afterEach(async () => {
    while (openConnections.length > 0) {
      const connection = openConnections.pop();
      await connection?.client.close();
      await connection?.server.close();
    }
  });

  it("DrizzleQueryError 取底层 cause、抹掉 SQL 与参数、带 DB_SCHEMA_STALE 并落日志", async () => {
    orchestrator.setScript.mockRejectedValueOnce(
      new DrizzleQueryError(
        'insert into "scene" (id, session_id) values (?, ?)',
        ["sc1", "sess_1"],
        new Error("no such table: scene"),
      ),
    );
    const client = await connect({});
    const result = await client.callTool({
      name: "workshop_set_script",
      arguments: { sessionId: "sess_1", markdown: "# 剧本" },
    });
    expect(result.isError).toBe(true);
    const data = jsonOf(result);
    expect(data["code"]).toBe("DB_SCHEMA_STALE");
    expect(data["error"]).toBe("no such table: scene");
    expect(String(data["error"])).not.toMatch(/insert into|params:|Failed query|sess_1/i);
    expect(log.error).toHaveBeenCalledTimes(1);
    const call = log.error.mock.calls.at(0);
    expect(call?.[0]).toMatchObject({
      code: "DB_SCHEMA_STALE",
      error: "no such table: scene",
      tool: "workshop_set_script",
    });
    expect(call?.[1]).toBe("MCP 工具执行失败");
  });

  it("schema 守卫与 LLM 未配置分别归到 DB_SCHEMA_STALE / LLM_NOT_CONFIGURED", async () => {
    const guarded = await connect({
      schemaGuard: () => {
        throw new Error("库结构陈旧（schema stale），请立即同步");
      },
    });
    const blocked = await guarded.callTool({
      name: "workshop_set_script",
      arguments: { sessionId: "sess_1", markdown: "# 剧本" },
    });
    expect(blocked.isError).toBe(true);
    expect(jsonOf(blocked)["code"]).toBe("DB_SCHEMA_STALE");
    expect(orchestrator.setScript).not.toHaveBeenCalled();

    orchestrator.generateScript.mockRejectedValueOnce(
      new Error("尚未配置生效模型，请先在设置页配置"),
    );
    const client = await connect({});
    const llm = await client.callTool({
      name: "workshop_generate_script",
      arguments: { sessionId: "sess_1" },
    });
    expect(llm.isError).toBe(true);
    expect(jsonOf(llm)["code"]).toBe("LLM_NOT_CONFIGURED");
    expect(jsonOf(llm)["error"]).toContain("尚未配置生效模型");
  });

  it("get_session 不存在时回 JSON 信封（NOT_FOUND + error），而不是裸文本", async () => {
    const client = await connect({});
    const result = await client.callTool({
      name: "workshop_get_session",
      arguments: { sessionId: "sess_missing" },
    });
    expect(result.isError).toBe(true);
    const data = jsonOf(result);
    expect(data["code"]).toBe("NOT_FOUND");
    expect(String(data["error"])).toContain("sess_missing");
  });

  it("提取失败带 logPointer 时 MCP 信封给出 extractionLog 指针与截断文案", async () => {
    const pointer = "log/current/workshop/generation-2026-12-29.log";
    const failure = new Error(
      `LLM 回包在 120 字符处被截断，请提高 maxTokens 或缩短输入；原始回包已写入提取日志：${pointer}`,
    );
    Object.assign(failure, { logPointer: pointer });
    orchestrator.buildStoryboard.mockRejectedValueOnce(failure);
    const client = await connect({});
    const result = await client.callTool({
      name: "workshop_build_storyboard",
      arguments: { sessionId: "sess_1" },
    });
    expect(result.isError).toBe(true);
    const data = jsonOf(result);
    expect(data["extractionLog"]).toBe(pointer);
    expect(String(data["error"])).toContain("截断");
    expect(String(data["error"])).toContain(pointer);
  });

  it("媒体 failed 载荷保留原字段与原文并统一 isError / code", async () => {
    const media = makeMedia({
      getTaskStatus: vi.fn(() =>
        Promise.resolve({
          error: "出图失败：显存不足",
          status: "failed" as const,
          taskId: "t-fail",
        }),
      ),
      submitShotImage: vi.fn(() =>
        Promise.resolve({
          error: "工坊生图需要有效的 shotId 或 characterId",
          status: "failed" as const,
        }),
      ),
    });
    const client = await connect({ media });
    const bad = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "nope" },
    });
    expect(bad.isError).toBe(true);
    const badData = jsonOf(bad);
    expect(badData["status"]).toBe("failed");
    expect(badData["error"]).toBe("工坊生图需要有效的 shotId 或 characterId");
    expect(badData["code"]).toBe("VALIDATION");

    const polled = await client.callTool({
      name: "workshop_poll_task",
      arguments: { taskId: "t-fail", waitSeconds: 0 },
    });
    expect(polled.isError).toBe(true);
    const pollData = jsonOf(polled);
    expect(pollData["status"]).toBe("failed");
    expect(pollData["taskId"]).toBe("t-fail");
    expect(pollData["error"]).toBe("出图失败：显存不足");
    expect(pollData["code"]).toBe("EXECUTION_FAILED");
  });

  it("批量视频失败逐项保留执行器原始错误，并置 isError / 顶层 code", async () => {
    orchestrator.getSession.mockResolvedValueOnce({
      projectId: "p1",
      shots: [{ id: "s1", index: 0, status: "stale" }],
    });
    const media = makeMedia({
      renderShotVideo: vi.fn(() =>
        Promise.resolve({
          error: "显存不足（执行器原文）",
          status: "failed" as const,
        }),
      ),
    });
    const client = await connect({ media });
    const result = await client.callTool({
      name: "workshop_submit_video",
      arguments: { sessionId: "sess_1", shotIds: ["s1"] },
    });
    expect(result.isError).toBe(true);
    const data = jsonOf(result);
    expect(data["error"]).toBe("显存不足（执行器原文）");
    expect(data["failed"]).toEqual([{ shotId: "s1", error: "显存不足（执行器原文）" }]);
    expect(data["code"]).toBe("EXECUTION_FAILED");
  });

  it("取消失败回传原因并统一 isError", async () => {
    const media = makeMedia({
      cancelTask: vi.fn(() =>
        Promise.resolve({ cancelled: false, error: "取消任务：底层取消原因" }),
      ),
    });
    const client = await connect({ media });
    const result = await client.callTool({
      name: "workshop_cancel_task",
      arguments: { taskId: "t1" },
    });
    expect(result.isError).toBe(true);
    const data = jsonOf(result);
    expect(data["cancelled"]).toBe(false);
    expect(data["error"]).toBe("取消任务：底层取消原因");
  });

  it("codefilm ok:false 保留 issues / filmId 等原字段，补 NOT_FOUND 与 isError", async () => {
    const client = await connect({ codefilm: makeCodefilm() });
    const result = await client.callTool({
      name: "codefilm_get_status",
      arguments: { filmId: "missing-film" },
    });
    expect(result.isError).toBe(true);
    const data = jsonOf(result);
    expect(data["ok"]).toBe(false);
    expect(data["filmId"]).toBe("missing-film");
    expect(data["issues"]).toEqual([]);
    expect(data["code"]).toBe("NOT_FOUND");
    expect(data["error"]).toBe("代码成片执行失败：代码成片不存在");
  });

  it("SDK 入参校验失败也回 JSON + VALIDATION，而不是裸 SDK 文本", async () => {
    const client = await connect({});
    const result = await client.callTool({
      name: "workshop_set_characters",
      arguments: { characters: [{}], sessionId: "sess_1" },
    });
    expect(result.isError).toBe(true);
    const data = jsonOf(result);
    expect(data["code"]).toBe("VALIDATION");
    expect(String(data["error"])).toContain("Input validation error");
    expect(log.error).toHaveBeenCalled();
  });
});
