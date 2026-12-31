/* sequential-await: MCP 队列用例逐条顺序调用工具并断言回包 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import type { WorkshopMediaExecutor } from "./media-executor";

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

  getSession: vi.fn(() => Promise.resolve({ id: "sess_1", projectId: "proj_1", shots: [] })),
}));

vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

function bodyOf(result: unknown): Record<string, unknown> {
  const parsed: unknown = JSON.parse(textOf(result));
  return asRecord(parsed) ?? {};
}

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

function makeMedia(overrides: Partial<WorkshopMediaExecutor> = {}): WorkshopMediaExecutor {
  return {
    autoselectShot: vi.fn(),
    cancelTask: vi.fn(),
    compose: vi.fn(),
    getTaskStatus: vi.fn(),
    getVideoStatus: vi.fn(),
    regenerateShot: vi.fn(),
    renderShotImage: vi.fn(),
    renderShotVideo: vi.fn(),
    reviewCharacter: vi.fn(),
    reviewScript: vi.fn(),
    reviewShot: vi.fn(),
    reviewShotImageReview: vi.fn(),
    reviseScript: vi.fn(),
    startRun: vi.fn(),
    submitCompose: vi.fn(),
    submitShotImage: vi.fn(),
    ...overrides,
  };
}

async function connect(media: WorkshopMediaExecutor) {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({ media, schemaGuard: () => undefined });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "queue-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

const snapshot = {
  activeCount: 1,
  generatedAt: "2026-01-01T00:00:00.000Z",
  items: [
    {
      actor: "agent:claude",
      etaSeconds: 45,
      kind: "image" as const,
      progress: 0,
      queuePosition: 2,
      shotId: "s1",
      startedAt: null,
      status: "pending" as const,
      taskId: "task-1",
    },
  ],
  queuedCount: 1,
  runningCount: 0,
  tasks: [],
};

describe("工坊 MCP 共享队列工具", () => {
  it("workshop_get_queue 按 sessionId 查询并回队列读数", async () => {
    const getQueue = vi.fn(() => Promise.resolve(snapshot));
    const client = await connect(makeMedia({ getQueue }));
    const result = await client.callTool({
      name: "workshop_get_queue",
      arguments: { sessionId: "sess_1" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(getQueue).toHaveBeenCalledWith({ sessionId: "sess_1" });
    const body = bodyOf(result);
    const items = isUnknownArray(body["items"]) ? body["items"] : [];
    expect(asRecord(items[0])).toMatchObject({
      etaSeconds: 45,
      queuePosition: 2,
      taskId: "task-1",
    });
  });

  it("workshop_poll_task pending 项带上 queuePosition 与 etaSeconds", async () => {
    const client = await connect(
      makeMedia({
        getQueue: vi.fn(() => Promise.resolve(snapshot)),
        getTaskStatus: vi.fn(() =>
          Promise.resolve({ status: "pending" as const, taskId: "task-1" }),
        ),
      }),
    );
    const result = await client.callTool({
      name: "workshop_poll_task",
      arguments: { taskId: "task-1", waitSeconds: 0 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const body = bodyOf(result);
    expect(body["pending"]).toBe(true);
    expect(body["queuePosition"]).toBe(2);
    expect(body["etaSeconds"]).toBe(45);
  });

  it("完成任务回包不含 queuePosition / etaSeconds，不回落成 NaN", async () => {
    const client = await connect(
      makeMedia({
        getQueue: vi.fn(() => Promise.resolve(snapshot)),
        getTaskStatus: vi.fn(() =>
          Promise.resolve({ status: "succeeded" as const, taskId: "task-1" }),
        ),
      }),
    );
    const result = await client.callTool({
      name: "workshop_poll_task",
      arguments: { taskId: "task-1", waitSeconds: 0 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const body = bodyOf(result);
    expect(body["status"]).toBe("succeeded");
    expect(body["etaSeconds"]).toBeUndefined();
    expect(body["queuePosition"]).toBeUndefined();
  });

  it("workshop_poll_video pending 项带上队列读数", async () => {
    const client = await connect(
      makeMedia({
        getQueue: vi.fn(() => Promise.resolve(snapshot)),
        getVideoStatus: vi.fn(() =>
          Promise.resolve({ status: "pending" as const, taskId: "task-1" }),
        ),
      }),
    );
    const result = await client.callTool({
      name: "workshop_poll_video",
      arguments: { sessionId: "sess_1", shotId: "s1", waitSeconds: 0 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const body = bodyOf(result);
    expect(body["pending"]).toBe(true);
    expect(body["queuePosition"]).toBe(2);
    expect(body["etaSeconds"]).toBe(45);
  });
});
