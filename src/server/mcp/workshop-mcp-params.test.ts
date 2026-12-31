/* sequential-await: 用例按顺序调用工具并读桩记录 */
/** set_storyboard 与 generate_image 的边界归一边界（从主翻译用例拆出，控制单文件行数）。 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";

const seen = vi.hoisted(() => ({ shots: [] as Array<unknown> }));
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

  setStoryboard: vi.fn((_id: string, list: Array<unknown>) => {
    seen.shots = list;
    return [{ id: "s1" }];
  }),
  generateImage: vi.fn((_id: string, _payload: { size?: unknown }) => ({ taskId: "t1" })),
  getSession: vi.fn(() => ({ characters: [], scenes: [], shots: [] })),
  mcpCompileContract: vi.fn(() => Promise.resolve({ attempts: 1, contract: {} })),
}));
vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/server/codefilm/mcp-compile", () => ({
  mcpCompileContract: orchestrator.mcpCompileContract,
}));
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

const SESSION = { sessionId: "sess_1" };
let client: Client;

beforeAll(async () => {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({ schemaGuard: () => undefined });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "workshop-mcp-params-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});

function resetCalls(): void {
  orchestrator.setStoryboard.mockClear();
  orchestrator.generateImage.mockClear();
}

function payloadOf(): { size?: unknown } {
  const calls = orchestrator.generateImage.mock.calls;
  return calls.at(-1)?.[1] ?? {};
}

describe("工坊 MCP 参数边界", () => {
  it("set_storyboard 兜住景别与可选枚举：脏景别落默认档，认不出的可选枚举当没给", async () => {
    resetCalls();
    await client.callTool({
      name: "workshop_set_storyboard",
      arguments: {
        ...SESSION,
        shots: [{ id: "s1", index: 0, shotType: "特写", motion: "hyper" }],
      },
    });
    const shots = isUnknownArray(seen.shots) ? seen.shots.filter(isPlainRecord) : [];
    expect(shots).toEqual([
      expect.objectContaining({
        id: "s1",
        shotType: "medium",
        status: "idle",
        prompt: "",
      }),
    ]);
    expect(shots[0]).not.toHaveProperty("motion", "hyper");
    expect(orchestrator.setStoryboard).toHaveBeenCalledWith("sess_1", shots);
    expect(JSON.stringify(shots)).not.toContain("hyper");
  });

  it("set_storyboard 剥离服务端状态与产出字段，新镜头补 status:idle", async () => {
    resetCalls();
    const result = await client.callTool({
      name: "workshop_set_storyboard",
      arguments: {
        ...SESSION,
        shots: [
          {
            id: "s1",
            index: 1,
            description: "新描述",
            status: "approved",
            imageUrl: "/api/generated/fake.png",
            clipUrl: "/api/generated/fake.mp4",
            review: { verdict: "pass" },
            approved: true,
          },
        ],
      },
    });
    expect(result.isError).toBeFalsy();
    const shots = isUnknownArray(seen.shots) ? seen.shots.filter(isPlainRecord) : [];
    expect(shots).toHaveLength(1);
    expect(shots[0]?.["status"]).toBe("idle");
    expect(shots[0]?.["description"]).toBe("新描述");
    expect(shots[0]?.["imageUrl"]).toBeUndefined();
    expect(shots[0]?.["clipUrl"]).toBeUndefined();
    expect(shots[0]?.["review"]).toBeUndefined();
    expect(shots[0]?.["approved"]).toBeUndefined();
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
    expect(oldStyle.size).toBeDefined();
    expect(oldStyle.size).toEqual(modern.size);

    resetCalls();
    await client.callTool({
      name: "workshop_generate_image",
      arguments: { ...SESSION, shotId: "s1" },
    });
    expect(payloadOf().size).toBeUndefined();
  });
});
