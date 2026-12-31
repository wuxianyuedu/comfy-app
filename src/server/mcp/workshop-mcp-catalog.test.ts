/* sequential-await: 目录工具用例逐条顺序调用各自工具并断言回包 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";

import { asRecord, isUnknownArray } from "~/lib/is-record";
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
  getOwnedWorkflowTemplateById: vi.fn(async () => ({
    id: "wf_img",
    name: "出图流",
    taskType: "T2I",
  })),
  upsertProjectWorkflowDefaultsByProjectId: vi.fn(() => undefined),

  createSession: vi.fn(() => ({ projectId: "proj_new", sessionId: "sess_new" })),
  getRunStatus: vi.fn(() => ({
    action: { kind: "done" },
    projectId: "p1",
    run: normalizeProductionRun({ status: "done" }),
  })),
  setMeta: vi.fn(() => ({ visualBible: "暖色胶片", negativeExtra: "lowres" })),
}));

vi.mock("~/server/workshop/orchestrator", () => orchestrator);
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
});

/** 必需的媒体执行器占位出口：目录工具用例只关心新增的可选目录方法。 */
function requiredMediaStubs() {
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
  };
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

describe("工坊 MCP 系列 / 资产目录工具", () => {
  it("create_session 透传 episodeId 与元信息，set_meta 透传视觉圣经与负面上限", async () => {
    const media: WorkshopMediaExecutor = { ...requiredMediaStubs() };
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ media, schemaGuard: () => undefined });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "catalog-meta-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    const created = await client.callTool({
      name: "workshop_create_session",
      arguments: {
        episodeId: "ep_1",
        idea: "一集",
        logline: "一句话梗概",
        tone: "热血",
        type: "animation",
      },
    });
    expect(created.isError, textOf(created)).toBeFalsy();
    expect(orchestrator.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        episodeId: "ep_1",
        logline: "一句话梗概",
        tone: "热血",
        type: "animation",
      }),
    );

    const meta = await client.callTool({
      name: "workshop_set_meta",
      arguments: { negativeExtra: "lowres", sessionId: "s1", visualBible: "暖色胶片" },
    });
    expect(meta.isError, textOf(meta)).toBeFalsy();
    expect(orchestrator.setMeta).toHaveBeenCalledWith("s1", {
      logline: undefined,
      negativeExtra: "lowres",
      title: undefined,
      tone: undefined,
      type: undefined,
      visualBible: "暖色胶片",
    });
  });

  it("create_session / set_meta 对词表外 type 报错而非静默忽略", async () => {
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ schemaGuard: () => undefined });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "catalog-invalid-type-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    const created = await client.callTool({
      name: "workshop_create_session",
      arguments: { type: "movie" },
    });
    expect(created.isError).toBe(true);
    expect(textOf(created)).toContain("项目类型无效");

    const meta = await client.callTool({
      name: "workshop_set_meta",
      arguments: { sessionId: "s1", type: "movie" },
    });
    expect(meta.isError).toBe(true);
    expect(textOf(meta)).toContain("项目类型无效");
  });

  it("list_workflows / list_skills 经媒体执行器返回目录并透传入参", async () => {
    const spies = {
      listSkills: vi.fn(() =>
        Promise.resolve({
          skills: [
            {
              category: "style",
              description: "动漫风格",
              name: "动漫",
              recommendedModel: null,
              slug: "anime",
              tags: ["style"],
            },
          ],
        }),
      ),
      listWorkflows: vi.fn(() =>
        Promise.resolve({
          kind: "image" as const,
          workflows: [
            {
              defaultMode: "T2I",
              id: "wf-1",
              model: "animagine",
              models: ["animagine"],
              modes: ["T2I"],
              name: "图类",
              referenceSlots: 1,
              taskType: "T2I",
              typeCategory: "image",
              typeLabel: "文生图",
            },
          ],
        }),
      ),
    };
    const media: WorkshopMediaExecutor = { ...requiredMediaStubs(), ...spies };
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ media, schemaGuard: () => undefined });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "catalog-discovery-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    const workflows = await client.callTool({
      name: "workshop_list_workflows",
      arguments: { kind: "image", sessionId: "s1" },
    });
    expect(workflows.isError, textOf(workflows)).toBeFalsy();
    expect(spies.listWorkflows).toHaveBeenCalledWith({ kind: "image", sessionId: "s1" });
    expect(textOf(workflows)).toContain("wf-1");

    const skills = await client.callTool({
      name: "workshop_list_skills",
      arguments: { category: "style", q: "动" },
    });
    expect(skills.isError, textOf(skills)).toBeFalsy();
    expect(spies.listSkills).toHaveBeenCalledWith({ category: "style", q: "动" });
    expect(textOf(skills)).toContain("anime");
  });

  it("11 个目录工具经媒体执行器调用对应出口并透传入参", async () => {
    const spies = {
      addToAssetLibrary: vi.fn(() => Promise.resolve({ created: 1 })),
      createEpisode: vi.fn(() => Promise.resolve({ id: "ep_1" })),
      createSeries: vi.fn(() => Promise.resolve({ id: "sr_1" })),
      createSeriesAsset: vi.fn(() => Promise.resolve({ id: "sa_1" })),
      getRunStatus: vi.fn(),
      linkSeriesAsset: vi.fn(() => Promise.resolve({ ok: true })),
      listAssets: vi.fn(() => Promise.resolve({ items: [], total: 0 })),
      listEpisodes: vi.fn(() => Promise.resolve([])),
      listSeries: vi.fn(() => Promise.resolve([])),
      listSeriesAssets: vi.fn(() => Promise.resolve([])),
      promoteCharacterToSeries: vi.fn(() => Promise.resolve({ promoted: 1 })),
      startRun: vi.fn(() =>
        Promise.resolve({
          action: { kind: "idle" as const },
          engineKick: "unavailable" as const,
          projectId: "p1",
          run: normalizeProductionRun({ status: "done" }),
          wrote: true,
        }),
      ),
      unlinkSeriesAsset: vi.fn(() => Promise.resolve({ ok: true })),
    };
    const media: WorkshopMediaExecutor = { ...requiredMediaStubs(), ...spies };
    const { buildWorkshopMcpServer } = await import("./workshop-mcp");
    const server = buildWorkshopMcpServer({ media, schemaGuard: () => undefined });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "catalog-test", version: "0.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    const cases: Array<[string, Record<string, unknown>]> = [
      ["workshop_list_series", { sessionId: "s1" }],
      ["workshop_create_series", { title: "系列" }],
      ["workshop_list_episodes", { seriesId: "sr_1" }],
      ["workshop_create_episode", { seriesId: "sr_1", title: "第一集" }],
      ["workshop_list_series_assets", { seriesId: "sr_1" }],
      ["workshop_create_series_asset", { kind: "style", name: "风格", seriesId: "sr_1" }],
      ["workshop_link_series_asset", { assetId: "sa_1", episodeId: "ep_1" }],
      ["workshop_unlink_series_asset", { assetId: "sa_1", sessionId: "s1" }],
      ["workshop_promote_character_to_series", { sessionId: "s1" }],
      ["workshop_list_assets", { sessionId: "s1" }],
      ["workshop_add_to_asset_library", { sessionId: "s1", shotId: "shot_1" }],
    ];
    for (const [name, args] of cases) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, `${name}: ${textOf(result)}`).toBeFalsy();
    }
    expect(spies.listSeries).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(spies.createSeries).toHaveBeenCalledWith({ title: "系列" });
    expect(spies.listEpisodes).toHaveBeenCalledWith({ seriesId: "sr_1" });
    expect(spies.createEpisode).toHaveBeenCalledWith({
      seriesId: "sr_1",
      title: "第一集",
    });
    expect(spies.listSeriesAssets).toHaveBeenCalledWith({ seriesId: "sr_1" });
    expect(spies.createSeriesAsset).toHaveBeenCalledWith({
      kind: "style",
      name: "风格",
      seriesId: "sr_1",
    });
    expect(spies.linkSeriesAsset).toHaveBeenCalledWith({ assetId: "sa_1", episodeId: "ep_1" });
    expect(spies.unlinkSeriesAsset).toHaveBeenCalledWith({ assetId: "sa_1", sessionId: "s1" });
    expect(spies.promoteCharacterToSeries).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(spies.listAssets).toHaveBeenCalledWith({ sessionId: "s1" });
    expect(spies.addToAssetLibrary).toHaveBeenCalledWith({
      sessionId: "s1",
      shotId: "shot_1",
    });

    const started = await client.callTool({
      name: "workshop_run_to_next_stop",
      arguments: { episodeId: "ep_1", sessionId: "s1", waitSeconds: 1 },
    });
    expect(started.isError, textOf(started)).toBeFalsy();
    expect(spies.startRun).toHaveBeenCalledWith(
      expect.objectContaining({ episodeId: "ep_1", sessionId: "s1" }),
    );
  });
});
