/* sequential-await: 逐个工具串行调用以断言守卫调用次数，顺序不能并行 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";

import { asRecord, isUnknownArray } from "~/lib/is-record";
import { schemaWriteBlockMessage, type SchemaSyncStatus } from "~/server/schema-status";

vi.mock("~/server/workshop/orchestrator", () => ({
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
}));
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

const STALE: SchemaSyncStatus = {
  ok: true,
  canPush: true,
  phase: "stale",
  detail: "含「会丢数据」的语句 8 条（删列 / 重建表）",
};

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

describe("工坊 MCP —— 库结构陈旧感知", () => {
  it("initialize instructions 带当前库结构状态、立即同步提示与 GET /api/schema 读数", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ schemaStatus: () => STALE });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "schema-instructions-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const instructions = client.getInstructions() ?? "";
      expect(instructions).toContain("【当前库结构状态：stale】");
      expect(instructions).toContain("写剧本 / 分镜会失败");
      expect(instructions).toContain("立即同步");
      expect(instructions).toContain("GET /api/schema 读数：");
      expect(instructions).toContain(STALE.detail ?? "");
      expect(instructions).toContain("workshop_set_script");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("写内容工具先过守卫：未就绪回 isError + 可行动说明，不调用服务端写实现", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const blocked = schemaWriteBlockMessage(STALE) ?? "";
    const guard = vi.fn(() => {
      throw new Error(blocked);
    });
    const server = buildWorkshopMcpServer({
      schemaGuard: guard,
      schemaStatus: () => STALE,
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "schema-guard-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const calls = [
        { name: "workshop_set_script", arguments: { markdown: "# 剧本", sessionId: "s1" } },
        {
          name: "workshop_set_storyboard",
          arguments: { sessionId: "s1", shots: [{ id: "sh1", index: 0 }] },
        },
        {
          name: "workshop_apply_script_impact",
          arguments: { markdown: "# 新剧本", sessionId: "s1" },
        },
        {
          name: "workshop_set_meta",
          arguments: { sessionId: "s1", title: "新标题" },
        },
      ];
      for (const call of calls) {
        const result = await client.callTool(call);
        expect(result.isError, `${call.name} 应被守卫挡下`).toBe(true);
        const text = textOf(result);
        expect(text).toContain("schema stale");
        expect(text).toContain("立即同步");
        expect(text).toContain("GET /api/schema 读数：");
      }
      expect(guard).toHaveBeenCalledTimes(calls.length);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
