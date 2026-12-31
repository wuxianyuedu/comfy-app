/**
 * MCP 取图 / 生图回顾（image content block）。
 * 钉四条：① workshop_get_image 按 url / shotId / characterId 回 image 块；
 * ② 生图 returnImage:true 在直投与媒体执行器分支都附 image 块；
 * ③ 未生图的镜头给出明确可行动错误；
 * ④ image 块形状符合 MCP 规范（type/data/mimeType）且文本 JSON 带降采样读数。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asRecord } from "~/lib/is-record";
import { normalizeProductionRun } from "~/lib/production/run-types";
import type { WorkshopMediaExecutor } from "./media-executor";

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const DATA_URL = `data:image/png;base64,${ONE_PIXEL_PNG}`;
type SessionState = {
  characters: Array<{
    id: string;
    portraits?: Array<{ createdAt: number; url: string }>;
    portraitUrl?: string;
  }>;
  shots: Array<{ id: string; imageUrl?: string }>;
};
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

  generateImage: vi.fn(
    (_id: string, _payload: Record<string, unknown>): Promise<Record<string, unknown>> =>
      Promise.resolve({ url: "data:image/png;base64,AA==" }),
  ),
  getSession: vi.fn((): Promise<SessionState | null> => Promise.resolve(null)),
}));
const saveComfySettings = vi.hoisted(() => vi.fn((patch: Record<string, unknown>) => patch));
vi.mock("~/server/workshop/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory07(orchestrator),
);
vi.mock("~/server/workshop/comfyui", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory71(saveComfySettings),
);
vi.mock("~/server/codefilm/mcp-compile", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory48(),
);
vi.mock("~/lib/media/size-preset-fs.server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory05(),
);
async function connect(media?: WorkshopMediaExecutor) {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer(media ? { media } : {});
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "image-tools-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}
function contentOf(result: unknown): Array<Record<string, unknown>> {
  const content = asRecord(result)?.["content"];
  return Array.isArray(content) ? content.map((item) => asRecord(item) ?? {}) : [];
}
function textOf(result: unknown): string {
  const first = contentOf(result).find((item) => item["type"] === "text");
  return typeof first?.["text"] === "string" ? first["text"] : "";
}
function mediaExecutor(overrides: Partial<WorkshopMediaExecutor> = {}): WorkshopMediaExecutor {
  return {
    autoselectShot: () => Promise.resolve({}),
    cancelTask: () => Promise.resolve({ cancelled: true }),
    compose: () => Promise.resolve({ status: "succeeded" }),
    getTaskStatus: () => Promise.resolve({ status: "failed", taskId: "task-0" }),
    getVideoStatus: () => Promise.resolve({ status: "failed", taskId: "task-0" }),
    regenerateShot: () => Promise.resolve({}),
    renderShotImage: () => Promise.resolve({ status: "failed" }),
    renderShotVideo: () => Promise.resolve({ status: "failed" }),
    reviewCharacter: () => Promise.resolve({}),
    reviewScript: () => Promise.resolve({}),
    reviewShot: () => Promise.resolve({}),
    reviewShotImageReview: () => Promise.resolve({}),
    reviseScript: () => Promise.resolve({}),
    startRun: () =>
      Promise.resolve({
        action: { kind: "idle" },
        engineKick: "unavailable",
        projectId: "proj_1",
        run: normalizeProductionRun(null),
        wrote: true,
      }),
    submitCompose: () => Promise.resolve({ status: "submitted", taskId: "compose:1" }),
    submitShotImage: () => Promise.resolve({ status: "submitted", taskId: "task-1" }),
    ...overrides,
  };
}
beforeEach(() => {
  orchestrator.generateImage.mockClear();
  orchestrator.getSession.mockReset();
  orchestrator.getSession.mockResolvedValue(null);
  saveComfySettings.mockClear();
});

describe("workshop_get_image", () => {
  it("按 url 取 data URL 图片：回 image 块 + 文本 JSON，默认不放大 1px 图", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_get_image",
      arguments: { url: DATA_URL },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const image = contentOf(result).find((item) => item["type"] === "image");
    expect(image).toEqual({ data: ONE_PIXEL_PNG, mimeType: "image/png", type: "image" });
    const raw: unknown = JSON.parse(textOf(result));
    const meta = asRecord(raw);
    expect(meta?.["downscaled"]).toBe(false);
    expect(meta?.["mimeType"]).toBe("image/png");
  });

  it("按 sessionId + shotId 取镜头图", async () => {
    orchestrator.getSession.mockResolvedValueOnce({
      characters: [],
      shots: [{ id: "s1", imageUrl: DATA_URL }],
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_get_image",
      arguments: { sessionId: "sess_1", shotId: "s1" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(contentOf(result).find((item) => item["type"] === "image")?.["data"]).toBe(
      ONE_PIXEL_PNG,
    );
    expect(orchestrator.getSession).toHaveBeenCalledWith("sess_1");
  });

  it("按 sessionId + characterId 取角色定妆照（缺 portraitUrl 时回落最新候选）", async () => {
    orchestrator.getSession.mockResolvedValueOnce({
      characters: [
        {
          id: "c1",
          portraits: [
            { createdAt: 1, url: "data:image/png;base64,AA==" },
            { createdAt: 2, url: DATA_URL },
          ],
        },
      ],
      shots: [],
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_get_image",
      arguments: { sessionId: "sess_1", characterId: "c1" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(contentOf(result).find((item) => item["type"] === "image")?.["data"]).toBe(
      ONE_PIXEL_PNG,
    );
  });

  it("镜头还没有图：明确报错而不是回空图", async () => {
    orchestrator.getSession.mockResolvedValueOnce({
      characters: [],
      shots: [{ id: "s1" }],
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_get_image",
      arguments: { sessionId: "sess_1", shotId: "s1" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("镜头还没有图片");
  });
});

describe("workshop_generate_image(returnImage)", () => {
  it("直投分支 returnImage:true：image 块 + 原 JSON 字段（含实际 seed）", async () => {
    orchestrator.generateImage.mockResolvedValueOnce({
      channel: "comfyui",
      seed: 2468,
      url: DATA_URL,
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1", returnImage: true },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(contentOf(result).find((item) => item["type"] === "image")?.["data"]).toBe(
      ONE_PIXEL_PNG,
    );
    expect(textOf(result)).toContain('"seed": 2468');
  });

  it("媒体执行器分支 returnImage:true：同步走 renderShotImage 并附 image 块", async () => {
    const renderShotImage = vi.fn(() =>
      Promise.resolve({
        imageUrl: DATA_URL,
        seed: 777,
        status: "succeeded" as const,
        taskId: "task-1",
      }),
    );
    const submitShotImage = vi.fn(() =>
      Promise.resolve({ status: "submitted" as const, taskId: "task-1" }),
    );
    const client = await connect(mediaExecutor({ renderShotImage, submitShotImage }));
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1", returnImage: true, seed: 777 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(renderShotImage).toHaveBeenCalled();
    expect(submitShotImage).not.toHaveBeenCalled();
    expect(contentOf(result).find((item) => item["type"] === "image")?.["data"]).toBe(
      ONE_PIXEL_PNG,
    );
    expect(textOf(result)).toContain('"seed": 777');
  });

  it("默认（不传 returnImage）仍只回文本 JSON", async () => {
    orchestrator.generateImage.mockResolvedValueOnce({ seed: 1, url: DATA_URL });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1" },
    });
    expect(contentOf(result).some((item) => item["type"] === "image")).toBe(false);
    expect(textOf(result)).toContain('"seed": 1');
  });
});
