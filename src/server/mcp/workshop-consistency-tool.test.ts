/**
 * MCP 只读一致性工具：工具清单标注只读、按 sessionId 调用唯一读数生产者，
 * 并把「未实现」与「没量到」原样回给 AI。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";

const checkSessionConsistency = vi.hoisted(() =>
  vi.fn(() =>
    Promise.resolve({
      projectId: "proj-1",
      thresholds: {
        faceSimilarityMin: 0.86,
        paletteHitMin: 0.8,
        propHitMin: 0.8,
        styleDriftMax: 0.12,
        version: "consistency-v1",
      },
      queue: {
        failed: [],
        passed: [],
        unimplemented: ["shot-1"],
        unimplementedLabels: ["未实现：人脸"],
        unmeasured: [],
      },
      rows: [],
      promptLint: [],
    }),
  ),
);

vi.mock("~/server/workshop/consistency-check", () => ({ checkSessionConsistency }));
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

describe("workshop_check_consistency", () => {
  it("作为只读工具注册并经唯一读数生产者返回报告", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "consistency-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const listed = await client.listTools();
      const tool = listed.tools.find((item) => item.name === "workshop_check_consistency");
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      expect(tool?.annotations?.destructiveHint).toBe(false);
      const result = await client.callTool({
        name: "workshop_check_consistency",
        arguments: { sessionId: "s1" },
      });
      expect(checkSessionConsistency).toHaveBeenCalledWith("s1");
      const text = JSON.stringify(result.content);
      expect(text).toContain("未实现：人脸");
      expect(result.isError).not.toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
