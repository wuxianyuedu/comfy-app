/**
 * 工坊 MCP 生图参数边界：seed / prompt / negative 透传、回包带实际 seed、
 * 内置 ComfyUI 生图参数（steps/cfg/samplerName/scheduler）可配置。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asRecord } from "~/lib/is-record";
import { toSizeSpec } from "~/lib/media/size-presets";
import { normalizeProductionRun } from "~/lib/production/run-types";
import type { WorkshopMediaExecutor } from "./media-executor";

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
      Promise.resolve({ url: "file://comfy/1.png" }),
  ),
  getSession: vi.fn(() => ({ shots: [], characters: [], scenes: [] })),
}));
const sizeCaseSubmitShotImage = vi.hoisted(() =>
  vi.fn((_args: Record<string, unknown>): Promise<{ status: "submitted"; taskId: string }> =>
    Promise.resolve({ status: "submitted", taskId: "t1" }),
  ),
);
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
  const server = buildWorkshopMcpServer(media ? { media } : { schemaGuard: () => undefined });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "generate-image-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function makeMedia(): WorkshopMediaExecutor {
  return {
    cancelTask: () => Promise.resolve({ cancelled: true }),
    compose: () => Promise.resolve({ status: "succeeded" }),
    getTaskStatus: () => Promise.resolve({ status: "failed", taskId: "t-0" }),
    getVideoStatus: () => Promise.resolve({ status: "failed", taskId: "t-0" }),
    renderShotImage: () => Promise.resolve({ status: "failed" }),
    renderShotVideo: () => Promise.resolve({ status: "failed" }),
    startRun: () =>
      Promise.resolve({
        action: { kind: "idle" },
        engineKick: "unavailable",
        projectId: "proj_1",
        run: normalizeProductionRun(null),
        wrote: true,
      }),
    submitCompose: () => Promise.resolve({ status: "submitted", taskId: "compose:1" }),
    reviewScript: () => Promise.resolve({ verdict: { pass: true }, history: [] }),
    reviseScript: () => Promise.resolve({ markdown: "" }),
    reviewShot: () => Promise.resolve({ verdict: { pass: true } }),
    reviewShotImageReview: () => Promise.resolve({ verdict: { pass: true } }),
    reviewCharacter: () => Promise.resolve({ verdict: { pass: true } }),
    autoselectShot: () =>
      Promise.resolve({ winnerTaskId: "t1", winnerImageUrl: "", candidates: [] }),
    regenerateShot: () => Promise.resolve({ ok: true }),
    submitShotImage: sizeCaseSubmitShotImage,
  };
}

function textOf(result: unknown): string {
  const content = asRecord(result)?.["content"];
  if (!Array.isArray(content)) {
    return "";
  }
  const first = asRecord(content[0]);
  return typeof first?.["text"] === "string" ? first["text"] : "";
}

beforeEach(() => {
  orchestrator.generateImage.mockClear();
  saveComfySettings.mockClear();
});

describe("workshop_generate_image 的 seed 边界", () => {
  it("直投分支把 seed/prompt/negative 透传给编排，并原样回包实际 seed", async () => {
    orchestrator.generateImage.mockResolvedValueOnce({
      channel: "comfyui",
      seed: 2468,
      url: "file://comfy/1.png",
    });
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: {
        sessionId: "sess_1",
        shotId: "s1",
        channel: "comfyui",
        negative: "lowres",
        prompt: "anime girl",
        seed: 2468,
      },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(orchestrator.generateImage).toHaveBeenCalledWith(
      "sess_1",
      expect.objectContaining({
        channel: "comfyui",
        negative: "lowres",
        prompt: "anime girl",
        seed: 2468,
        shotId: "s1",
      }),
    );
    expect(textOf(result)).toContain('"seed": 2468');
  });

  it("媒体执行器分支透传 seed，并把执行器回包（含 seed）原样返回", async () => {
    const submitShotImage = vi.fn(() =>
      Promise.resolve({
        seed: 777,
        status: "submitted" as const,
        taskId: "task-1",
      }),
    );
    const media: WorkshopMediaExecutor = {
      cancelTask: () => Promise.resolve({ cancelled: true }),
      compose: () => Promise.resolve({ status: "succeeded" }),
      getTaskStatus: () => Promise.resolve({ status: "failed", taskId: "task-0" }),
      getVideoStatus: () => Promise.resolve({ status: "failed", taskId: "task-0" }),
      renderShotImage: () => Promise.resolve({ status: "failed" }),
      renderShotVideo: () => Promise.resolve({ status: "failed" }),
      startRun: () =>
        Promise.resolve({
          action: { kind: "idle" },
          engineKick: "unavailable",
          projectId: "proj_1",
          run: normalizeProductionRun(null),
          wrote: true,
        }),
      submitCompose: () => Promise.resolve({ status: "submitted", taskId: "compose:1" }),
      reviewScript: vi.fn(() => Promise.resolve({ verdict: { pass: true }, history: [] })),
      reviseScript: vi.fn(() => Promise.resolve({ markdown: "" })),
      reviewShot: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      reviewShotImageReview: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      reviewCharacter: vi.fn(() => Promise.resolve({ verdict: { pass: true } })),
      autoselectShot: vi.fn(() =>
        Promise.resolve({ winnerTaskId: "t1", winnerImageUrl: "", candidates: [] }),
      ),
      regenerateShot: vi.fn(() => Promise.resolve({ ok: true })),

      submitShotImage,
    };
    const client = await connect(media);
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1", workflowId: "wf-1", seed: 777 },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(submitShotImage).toHaveBeenCalledWith(
      expect.objectContaining({
        seed: 777,
        sessionId: "sess_1",
        shotId: "s1",
        workflowId: "wf-1",
      }),
    );
    expect(textOf(result)).toContain('"seed": 777');
  });

  it("set_comfy_workflow 保存内置生图参数（steps/cfg/samplerName/scheduler）", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_set_comfy_workflow",
      arguments: {
        checkpoint: "anime.safetensors",
        steps: 30,
        cfg: 6,
        samplerName: "euler",
        scheduler: "karras",
      },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(saveComfySettings).toHaveBeenCalledWith(
      expect.objectContaining({
        checkpoint: "anime.safetensors",
        steps: 30,
        cfg: 6,
        samplerName: "euler",
        scheduler: "karras",
      }),
    );
  });
});

describe("定妆照默认档与尺寸入参校验", () => {
  it('角色定妆照默认档 "3:4" + "2k" 解析结果 clarity 必须是 "2k"', () => {
    const spec = toSizeSpec({ ratio: "3:4", clarity: "2k" });
    expect(spec.clarity).toBe("2k");
    expect(spec.ratio).toBe("3:4");
  });

  it("generate_image 走角色定妆照默认分支时透传 2k", async () => {
    sizeCaseSubmitShotImage.mockClear();
    const client = await connect(makeMedia());
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", characterId: "char_1" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    const call = sizeCaseSubmitShotImage.mock.calls.at(-1)?.[0] ?? {};
    expect(call["characterId"]).toBe("char_1");
    expect(asRecord(call["size"])).toMatchObject({ clarity: "2k", ratio: "3:4" });
    await client.close();
  });

  it("非法 clarity（大写 2K）在入参校验层报错并列出合法取值", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1", clarity: "2K" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("清晰度档无效");
    expect(textOf(result)).toContain("2k");
    await client.close();
  });

  it("非法 ratio（banana）在入参校验层报错并列出合法取值", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1", ratio: "banana" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("比例无效");
    expect(textOf(result)).toContain("16:9");
    await client.close();
  });

  it("合法短标签归一后把回落写进回包 warnings", async () => {
    orchestrator.generateImage.mockClear();
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1", ratio: "16:9", clarity: "1080p" },
    });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(textOf(result)).toContain('"warnings"');
    await client.close();
  });

  it("非法 referenceRoles 在入参校验层报错并列出合法取值", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "workshop_generate_image",
      arguments: { sessionId: "sess_1", shotId: "s1", referenceRoles: ["banana"] },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("identity");
    await client.close();
  });
});
