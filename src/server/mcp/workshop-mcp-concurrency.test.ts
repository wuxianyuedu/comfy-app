// 工坊 MCP 乐观并发：updatedAt 版本凭据、expectedUpdatedAt 透传、
// stale 读数回包与冲突错误信封。
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";
import { WriteConflictError } from "~/server/workshop/write-merge";
import { recordValueWriteOutcome } from "~/server/workshop/write-outcome";

const orchestrator = vi.hoisted(() => ({
  readProjectWorkflowDefaultsByProjectId: vi.fn(() => ({
    imageWorkflowId: "",
    videoWorkflowId: "",
    lipSyncWorkflowId: "",
    ttsWorkflowId: "",
  })),
  getProjectOwnerByProjectId: vi.fn(() => ({ id: "proj_1", name: "P", userId: "u1" })),
  getOwnedWorkflowTemplateById: vi.fn(() => ({
    id: "wf_img",
    name: "出图流",
    taskType: "T2I",
  })),
  upsertProjectWorkflowDefaultsByProjectId: vi.fn(() => undefined),

  getSession: vi.fn(),
  getRunStatus: vi.fn(),
  controlRun: vi.fn(),
  startRun: vi.fn(),
  setMeta: vi.fn(),
  patchShot: vi.fn(),
  patchCharacter: vi.fn(),
  setScript: vi.fn(),
  setStoryboard: vi.fn(),
  setCharacters: vi.fn(),
  buildStoryboard: vi.fn(),
  extractCharacters: vi.fn(),
  generateScript: vi.fn(),
  setIdea: vi.fn(),
  applyScriptImpact: vi.fn(),
  estimateRun: vi.fn(),
  previewScriptImpact: vi.fn(),
}));
vi.mock("~/server/workshop/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory07(orchestrator),
);

const SESSION_STATE = {
  id: "sess_1",
  updatedAt: "2026-01-01T00:00:00.000Z",
  idea: "",
  stage: "storyboard",
  projectId: null,
  meta: {
    title: "并发测试",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "",
    visualBible: "",
    negativeExtra: "",
  },
  scenes: [],
  characters: [],
  shots: [],
};

let client: Client;

beforeAll(async () => {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({ schemaGuard: () => undefined });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "workshop-mcp-concurrency-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});

beforeEach(() => {
  vi.clearAllMocks();
  orchestrator.getSession.mockResolvedValue(SESSION_STATE);
});

function textOf(result: unknown): string {
  const content = isPlainRecord(result) ? result["content"] : undefined;
  if (!isUnknownArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      const text = isPlainRecord(part) ? part["text"] : undefined;
      return typeof text === "string" ? text : "";
    })
    .join("\n");
}

function parsePayload(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (!isPlainRecord(parsed)) {
    throw new Error("回包不是 JSON 对象");
  }
  return parsed;
}

async function callTool(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  return { result, text: textOf(result) };
}

describe("工坊 MCP 乐观并发", () => {
  it("workshop_get_session 回包带 updatedAt 版本凭据", async () => {
    const { result, text } = await callTool("workshop_get_session", { sessionId: "sess_1" });
    expect(result.isError).not.toBe(true);
    const payload = parsePayload(text);
    expect(payload["updatedAt"]).toBe("2026-01-01T00:00:00.000Z");
  });

  it("写工具透传 expectedUpdatedAt 并把 stale / updatedAt 带回包", async () => {
    let received: Array<unknown> = [];
    orchestrator.setMeta.mockImplementation((...args: Array<unknown>) => {
      received = args;
      const value = { title: "新标题" };
      recordValueWriteOutcome(value, { stale: true, updatedAt: "2026-01-02T00:00:00.000Z" });
      return value;
    });
    const { result, text } = await callTool("workshop_set_meta", {
      sessionId: "sess_1",
      title: "新标题",
      expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(result.isError).not.toBe(true);
    expect(received[2]).toEqual({ expectedUpdatedAt: "2026-01-01T00:00:00.000Z" });
    const payload = parsePayload(text);
    expect(payload["title"]).toBe("新标题");
    expect(payload["stale"]).toBe(true);
    expect(payload["updatedAt"]).toBe("2026-01-02T00:00:00.000Z");
  });

  it("不传 expectedUpdatedAt 时保持旧调用形状，并照常回 stale 读数", async () => {
    let argCount = 0;
    orchestrator.setMeta.mockImplementation((...args: Array<unknown>) => {
      argCount = args.length;
      const value = { title: "旧调用" };
      recordValueWriteOutcome(value, { stale: false, updatedAt: "2026-01-01T00:00:00.000Z" });
      return value;
    });
    const { result, text } = await callTool("workshop_set_meta", {
      sessionId: "sess_1",
      title: "旧调用",
    });
    expect(result.isError).not.toBe(true);
    expect(argCount).toBe(2);
    const payload = parsePayload(text);
    expect(payload["stale"]).toBe(false);
  });

  it("patch_shot 透传 expectedUpdatedAt 并回 stale / updatedAt", async () => {
    let received: Array<unknown> = [];
    const shot = { id: "shot_1", index: 1, prompt: "新提示词" };
    orchestrator.patchShot.mockImplementation((...args: Array<unknown>) => {
      received = args;
      recordValueWriteOutcome(shot, { stale: true, updatedAt: "2026-01-03T00:00:00.000Z" });
      return shot;
    });
    orchestrator.getSession.mockResolvedValue({ ...SESSION_STATE, shots: [shot] });
    const { result, text } = await callTool("workshop_patch_shot", {
      sessionId: "sess_1",
      shotId: "shot_1",
      patch: { description: "镜头描述" },
      expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(result.isError).not.toBe(true);
    expect(received[3]).toEqual({ expectedUpdatedAt: "2026-01-01T00:00:00.000Z" });
    const payload = parsePayload(text);
    expect(payload["stale"]).toBe(true);
    expect(payload["updatedAt"]).toBe("2026-01-03T00:00:00.000Z");
  });

  it("版本冲突归为 CONFLICT 并置 isError，回包点名冲突对象与重读指引", async () => {
    orchestrator.setMeta.mockRejectedValue(
      new WriteConflictError(
        "版本冲突：expectedUpdatedAt=old 与当前 new 不一致；冲突对象：shot:shot_1（对方改了 prompt: 旧 → 新）；对方 actor：ai-peer。请先重读 workshop_get_session 后再改。",
        [{ objectId: "shot_1", objectType: "shot", summary: "对方改了 prompt: 旧 → 新" }],
      ),
    );
    const { result, text } = await callTool("workshop_set_meta", {
      sessionId: "sess_1",
      title: "冲突写入",
      expectedUpdatedAt: "old",
    });
    expect(result.isError).toBe(true);
    const payload = parsePayload(text);
    expect(payload["code"]).toBe("CONFLICT");
    expect(String(payload["error"])).toContain("shot_1");
    expect(String(payload["error"])).toContain("workshop_get_session");
  });
});
