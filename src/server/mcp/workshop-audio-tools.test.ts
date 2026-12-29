/**
 * 工坊音频 MCP 工具：5 个新工具的参数翻译、会话设置落盘与
 * compose_final 的 audio 透传。
 */
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asRecord } from "~/lib/is-record";
import type { WorkshopMediaExecutor } from "./media-executor";

const deps = vi.hoisted(() => {
  const settings = new Map<string, Record<string, unknown>>();
  return {
    media: {
      cancelTask: vi.fn(),
      compose: vi.fn(),
      getTaskStatus: vi.fn(),
      getVideoStatus: vi.fn(),
      listVoices: vi.fn(() =>
        Promise.resolve({
          bgmTracks: ["bgm-main.mp3"],
          ttsWorkflows: [{ id: "wf-tts", name: "配音工作流", taskType: "TTS" }],
          voiceCatalog: [{ id: "v-enum", name: "播音女声", workflowIds: ["wf-tts"] }],
        }),
      ),
      renderShotImage: vi.fn(),
      renderShotVideo: vi.fn(),
      startRun: vi.fn(),
      submitCompose: vi.fn(() =>
        Promise.resolve({ status: "submitted" as const, taskId: "task-compose" }),
      ),
      submitShotImage: vi.fn(),
      synthesizeShotAudio: vi.fn((input: { shotId: string }) =>
        Promise.resolve({
          audioUrl: "/api/generated/audio/a.mp3",
          shotId: input.shotId,
          status: "succeeded" as const,
          taskId: "task-tts",
        }),
      ),
      uploadShotAudio: vi.fn((input: { shotId: string }) =>
        Promise.resolve({
          audioUrl: "/api/generated/workshop-audio/s/s1.mp3",
          shotId: input.shotId,
          status: "succeeded" as const,
        }),
      ),
      reviewScript: vi.fn(),
      reviseScript: vi.fn(),
      reviewShot: vi.fn(),
      reviewShotImageReview: vi.fn(),
      reviewCharacter: vi.fn(),
      autoselectShot: vi.fn(),
      regenerateShot: vi.fn(),
    } satisfies WorkshopMediaExecutor,
    orchestrator: {
      getSession: vi.fn(() => ({
        characters: [{ id: "c1", name: "阿明", voice: { timbre: "旧音色" }, voiceId: "v-new" }],
        id: "sess_1",
        shots: [{ id: "s1", voice: { timbre: "v-shot" } }],
      })),
    },
    settings,
  };
});

vi.mock("~/server/workshop/orchestrator", () => deps.orchestrator);
vi.mock("~/server/workshop/audio-settings", () => ({
  DEFAULT_BGM_DUCKING: true,
  DEFAULT_BGM_VOLUME: 0.35,
  readAudioSettings: vi.fn((sessionId: string) =>
    Promise.resolve({
      bgm: null,
      subtitles: { language: "zh-CN", on: true, wordLevel: false },
      ...deps.settings.get(sessionId),
    }),
  ),
  writeAudioSettings: vi.fn(
    (
      sessionId: string,
      patch: { bgm?: unknown; subtitles?: Record<string, unknown>; ttsWorkflowId?: string },
    ) => {
      const prev: Record<string, unknown> = {
        bgm: null,
        subtitles: { language: "zh-CN", on: true, wordLevel: false },
        ...deps.settings.get(sessionId),
      };
      const next = {
        ...prev,
        ...(patch.bgm === undefined ? {} : { bgm: patch.bgm }),
        subtitles: {
          ...asRecord(prev["subtitles"]),
          ...patch.subtitles,
        },
        ...(patch.ttsWorkflowId === undefined ? {} : { ttsWorkflowId: patch.ttsWorkflowId }),
      };
      deps.settings.set(sessionId, next);
      return Promise.resolve(next);
    },
  ),
}));

async function connect() {
  const { buildWorkshopMcpServer } = await import("./workshop-mcp");
  const server = buildWorkshopMcpServer({ media: deps.media });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "audio-test", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function payloadOf(result: unknown): Record<string, unknown> {
  const content = asRecord(result)?.["content"];
  const first = Array.isArray(content) ? asRecord(content[0]) : null;
  const text = typeof first?.["text"] === "string" ? first["text"] : "{}";
  const parsed: unknown = JSON.parse(text);
  return asRecord(parsed) ?? {};
}

describe("工坊音频 MCP 工具", () => {
  let client: Client;

  beforeEach(async () => {
    vi.clearAllMocks();
    deps.settings.clear();
    client = await connect();
  });

  it("list_voices 返回角色音色绑定、去重音色、TTS 候选与 BGM 曲目", async () => {
    const result = await client.callTool({
      name: "workshop_list_voices",
      arguments: { sessionId: "sess_1" },
    });
    const body = payloadOf(result);
    expect(body["ttsWorkflows"]).toEqual([{ id: "wf-tts", name: "配音工作流", taskType: "TTS" }]);
    expect(body["bgmTracks"]).toEqual(["bgm-main.mp3"]);
    expect(body["voiceCatalog"]).toEqual([
      { id: "v-enum", name: "播音女声", workflowIds: ["wf-tts"] },
    ]);
    expect(body["voices"]).toEqual(["v-new", "v-shot"]);
    expect(body["characters"]).toEqual([expect.objectContaining({ id: "c1", voiceId: "v-new" })]);
  });

  it("set_shot_audio 保存 ttsWorkflowId 并调用媒体执行器", async () => {
    const result = await client.callTool({
      name: "workshop_set_shot_audio",
      arguments: {
        sessionId: "sess_1",
        shotId: "s1",
        ttsWorkflowId: "wf-tts",
        text: "你好",
        voiceId: "v-new",
        waitSeconds: 10,
      },
    });
    expect(result.isError).toBeFalsy();
    expect(deps.settings.get("sess_1")?.["ttsWorkflowId"]).toBe("wf-tts");
    expect(deps.media.synthesizeShotAudio).toHaveBeenCalledWith(
      expect.objectContaining({ shotId: "s1", text: "你好", voiceId: "v-new" }),
    );
    expect(payloadOf(result)["audioUrl"]).toBe("/api/generated/audio/a.mp3");
  });

  it("set_bgm 拒收库中不存在的曲目，命中后落盘 BGM 设置", async () => {
    const missing = await client.callTool({
      name: "workshop_set_bgm",
      arguments: { sessionId: "sess_1", trackId: "nope.mp3" },
    });
    expect(missing.isError).toBeTruthy();

    const ok = await client.callTool({
      name: "workshop_set_bgm",
      arguments: { sessionId: "sess_1", trackId: "bgm-main.mp3", volume: 0.5 },
    });
    expect(ok.isError).toBeFalsy();
    expect(deps.settings.get("sess_1")?.["bgm"]).toEqual({
      ducking: true,
      name: "bgm-main.mp3",
      volume: 0.5,
    });
  });

  it("set_bgm preset=none 清空 BGM；set_subtitles 更新字幕配置", async () => {
    await client.callTool({
      name: "workshop_set_bgm",
      arguments: { sessionId: "sess_1", trackId: "bgm-main.mp3" },
    });
    const cleared = payloadOf(
      await client.callTool({
        name: "workshop_set_bgm",
        arguments: { sessionId: "sess_1", preset: "none" },
      }),
    );
    expect(cleared["bgm"]).toBeNull();

    const sub = payloadOf(
      await client.callTool({
        name: "workshop_set_subtitles",
        arguments: { sessionId: "sess_1", language: "en-US", on: false, wordLevel: true },
      }),
    );
    expect(sub["subtitles"]).toEqual({ language: "en-US", on: false, wordLevel: true });
  });

  it("upload_audio 转交媒体执行器并返回回写地址", async () => {
    const result = await client.callTool({
      name: "workshop_upload_audio",
      arguments: { sessionId: "sess_1", shotId: "s1", path: "/tmp/a.mp3" },
    });
    expect(result.isError).toBeFalsy();
    expect(deps.media.uploadShotAudio).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/tmp/a.mp3", shotId: "s1" }),
    );
    expect(payloadOf(result)["status"]).toBe("succeeded");
  });

  it("compose_final 把 audio 配置透传给 submitCompose", async () => {
    const result = await client.callTool({
      name: "workshop_compose_final",
      arguments: {
        sessionId: "sess_1",
        render: true,
        encodeProfile: "review",
        interpolate: true,
        audio: { dialogue: false, bgm: { ducking: false, volume: 0.2 }, loudnorm: true },
      },
    });
    expect(result.isError).toBeFalsy();
    expect(deps.media.submitCompose).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: { dialogue: false, bgm: { ducking: false, volume: 0.2 }, loudnorm: true },
        encodeProfile: "review",
        interpolate: true,
        render: true,
        sessionId: "sess_1",
      }),
    );
  });
});
