/**
 * MCP → CLI 交接判据：workshop_create_session 未传 projectId 时必须回真实 projectId，
 * 且与 workshop_get_session 读到的同一份 —— 此前只回显入参（null），AI 只能再反查。
 * 独立成文件以免把主用例文件撑过文件长度收缩棘轮。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";

import { asRecord } from "~/lib/is-record";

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

  createSession: vi.fn(() => ({ projectId: "proj_new", sessionId: "sess_new" })),
  getSession: vi.fn(() => ({
    characters: [],
    id: "sess_new",
    projectId: "proj_new",
    shots: [],
  })),
}));

vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/server/workshop/comfyui", () => ({ saveComfySettings: vi.fn() }));
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

function textOf(result: unknown): string {
  const content = asRecord(result)?.["content"];
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      const text = asRecord(part)?.["text"];
      return typeof text === "string" ? text : "";
    })
    .join("\n");
}

describe("workshop_create_session → CLI 的 projectId 交接", () => {
  it("未传 projectId：回包 projectId 非空，且等于 get_session 读到的值", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "handoff-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    const created = await client.callTool({
      name: "workshop_create_session",
      arguments: { idea: "一只猫" },
    });
    expect(created.isError).toBeFalsy();
    const payload = asRecord(JSON.parse(textOf(created)));
    expect(payload?.["sessionId"]).toBe("sess_new");
    expect(payload?.["projectId"]).toBe("proj_new");
    const projectId = payload?.["projectId"];

    const got = await client.callTool({
      name: "workshop_get_session",
      arguments: { sessionId: "sess_new" },
    });
    expect(got.isError).toBeFalsy();
    expect(asRecord(JSON.parse(textOf(got)))?.["projectId"]).toBe(projectId);
    expect(projectId).toBeTruthy();
  });

  it("设置项目默认工作流并回读", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "wd-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const res = await client.callTool({
      name: "workshop_set_workflow_defaults",
      arguments: { sessionId: "sess_new", imageWorkflowId: "wf_img" },
    });
    expect(res.isError).toBeFalsy();
    const payload = asRecord(JSON.parse(textOf(res)));
    expect(payload?.["projectId"]).toBe("proj_new");
    expect(asRecord(payload?.["workflowDefaults"])?.["imageWorkflowId"]).toBe("wf_img");
  });
});
