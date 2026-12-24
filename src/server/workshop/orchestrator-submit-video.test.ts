// ── submitVideo 逐镜生成入参与尾帧接力（自 orchestrator.test.ts 拆出，收在本文件的既有用例不再增长）──
// 钉三件事：① comfyui 通道不再丢 frames/fps，duration/seed/size 一并透传；
// ② api 通道透传 duration/seed，画幅按**视频场景**生效表折成 WxH；
// ③ 尾帧接力在生成本镜前真抽来源片段尾帧，任何回落都回包注明、不静默。
import { describe, expect, it, vi } from "vitest";

import type { LLMMessage } from "~/lib/llm/types";
import type { WorkshopSessionState } from "./types";
import type { WorkshopLLMConfig } from "./llm";
import { isProjectType, type Shot } from "~/lib/workshop/types";
import { asRecord } from "~/lib/is-record";
import type { CreateSessionInput } from "./repository";
import { submitVideoViaApi } from "./api-channel";
import { submitVideoViaComfyUI } from "./comfyui";
import { extractRelayFrameDataUrl } from "./tail-relay";

/* 生效表换桩：把 image 场景 16:9 / 1k 改成 1280×720（项目默认
 * 1024×576），验证 api 通道的 WxH 折算读的是现读的生效表；video 场景改成
 * 1920×1088，钉「生视频按视频档尺寸表折算、不误用图片档」。 */
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { mergeSizePresetTable } = await import("~/lib/media/size-presets");
  return {
    loadSizePresetTable: () =>
      Promise.resolve(
        mergeSizePresetTable({
          image: { "16:9 横屏": { "1k": { width: 1280, height: 720 } } },
          video: { "16:9 横屏": { "1k": { width: 1920, height: 1088 } } },
        }),
      ),
  };
});

const { store } = vi.hoisted(() => ({
  store: new Map<string, WorkshopSessionState>(),
}));

vi.mock("./repository", () => {
  const createSession = vi.fn((input: CreateSessionInput = {}) => {
    const id = `sess_${Math.random().toString(36).slice(2)}`;
    const state: WorkshopSessionState = {
      idea: input.idea ?? "",
      meta: {
        title: input.title ?? "未命名工坊项目",
        // input.type 是外来 string，用运行期枚举守卫收进 ProjectType，认不出就回落默认档。
        type: isProjectType(input.type) ? input.type : "short_video",
        tone: input.tone ?? "",
        logline: input.logline ?? "",
        scriptMarkdown: "",
      },
      scenes: [],
      characters: [],
      shots: [],
      stage: "script",
      projectId: null,
    };
    store.set(id, state);
    return { sessionId: id, projectId: "proj_mock" };
  });
  const getSession = vi.fn((id: string) => store.get(id) ?? null);
  const updateState = vi.fn((id: string, state: WorkshopSessionState) => {
    store.set(id, state);
  });
  const listSessions = vi.fn(() => []);
  const deleteSession = vi.fn((id: string) => {
    const had = store.has(id);
    store.delete(id);
    return had;
  });
  return {
    createSession,
    getSession,
    updateState,
    listSessions,
    deleteSession,
  };
});

vi.mock("./llm", () => ({
  getWorkshopLLMConfig: vi.fn((): Promise<WorkshopLLMConfig> =>
    Promise.resolve({
      baseUrl: "http://x",
      model: "m",
      apiKey: null,
      temperature: 0.7,
      maxTokens: 100,
    }),
  ),
  completeWorkshopLLM: vi.fn(
    (_cfg: WorkshopLLMConfig, messages: Array<LLMMessage>): Promise<string> => {
      const sys = typeof messages[0]?.content === "string" ? messages[0].content : "";
      if (sys.includes("编剧")) {
        return Promise.resolve("# 场景1 · 咖啡馆\nΔ 小满走进咖啡馆。\nV1 小满：今天天气真好。");
      }
      if (sys.includes("剧本分析师")) {
        return Promise.resolve(
          JSON.stringify([
            {
              name: "小满",
              ageGender: "女,20岁",
              appearance: "短发",
              costume: "红裙",
              personality: "活泼",
              styleTags: ["厚涂"],
            },
          ]),
        );
      }
      if (sys.includes("分镜师")) {
        return Promise.resolve(
          JSON.stringify([
            {
              sceneHeading: "场景1 · 咖啡馆",
              shotType: "wide",
              description: "全景",
              characterNames: ["小满"],
              dialogue: "",
            },
          ]),
        );
      }
      return Promise.resolve("");
    },
  ),
}));

vi.mock("./api-channel", () => ({
  generateImageViaApi: vi.fn(() => "http://img/1.png"),
  submitVideoViaApi: vi.fn(() => ({ remoteTaskId: "task123" })),
  pollVideoViaApi: vi.fn(() => ({
    url: "http://vid/1.mp4",
    pending: false,
  })),
  resolveMediaDataUrl: vi.fn((ref: string) => ref),
}));

vi.mock("./comfyui", () => ({
  generateImageViaComfyUI: vi.fn(() => ({ seed: 42, url: "file://comfy/1.png" })),
  submitVideoViaComfyUI: vi.fn(() => ({ url: "file://comfy/v.mp4" })),
  saveComfySettings: vi.fn((p: unknown) => p),
  resolveComfyBase: vi.fn(() => "http://127.0.0.1:8188"),
}));

/* 尾帧接力抽帧换桩：默认「抽不到」（null）⇒ 走回落；命中用例逐条 mockResolvedValueOnce。 */
vi.mock("./tail-relay", () => ({
  extractRelayFrameDataUrl: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("./final-compose", () => ({
  buildCompositionPlan: vi.fn((title: string, shots: Array<Shot>) => ({
    project: title,
    exportedAt: "",
    totalShots: shots.length,
    totalDurationSec: 0,
    segments: shots.map((s, i) => ({
      order: i + 1,
      shotId: s.id,
      scene: s.sceneHeading,
      shotType: s.shotType,
      prompt: s.prompt,
      imageUrl: s.imageUrl ?? null,
      clipUrl: s.clipUrl ?? null,
      durationSec: 4,
      motion: s.motion ?? "medium",
      transition: s.transition ?? "cut",
      dialogue: s.dialogue ?? "",
    })),
  })),
  writeCompositionPlan: vi.fn(() => "/data/workshop-compositions/x.json"),
}));

import * as orchestrator from "./orchestrator";

/* ── 生视频逐镜入参（时长 / 画幅 / 种子 / 尾帧接力）────────────────────
 * 钉三件事：① comfyui 通道不再丢 frames/fps，duration/seed/size 一并透传；
 * ② api 通道透传 duration/seed，画幅按**视频场景**生效表折成 WxH；
 * ③ 尾帧接力在生成本镜前真抽来源片段尾帧，任何回落都回包注明、不静默。 */
describe("submitVideo 逐镜生成入参与尾帧接力", () => {
  /** 走满前四阶段拿分镜首镜；每条独立 idea，避开 createSession 的去重合并。 */
  async function seedShot(idea: string) {
    const { sessionId: id } = await orchestrator.createSession({ idea });
    await orchestrator.setIdea(id, "x");
    await orchestrator.generateScript(id);
    await orchestrator.extractCharacters(id);
    const board = await orchestrator.buildStoryboard(id);
    return { id, shot: board.shots[0]! };
  }

  it("comfyui 通道：duration/frames/fps/seed/size 一并透传（不再通道侧丢弃）", async () => {
    const { id, shot } = await seedShot("video-params-comfyui");
    const r = await orchestrator.submitVideo(id, {
      shotId: shot.id,
      channel: "comfyui",
      duration: 5,
      frames: 121,
      fps: 24,
      seed: 42,
      size: { clarity: "1k", multiple: 64, ratio: "16:9 横屏" },
    });
    expect(vi.mocked(submitVideoViaComfyUI).mock.calls.at(-1)?.[0]).toMatchObject({
      duration: 5,
      frames: 121,
      fps: 24,
      seed: 42,
      size: { clarity: "1k", multiple: 64, ratio: "16:9 横屏" },
    });
    expect(r.url).toBe("file://comfy/v.mp4");
  });

  it("api 通道：duration/seed 透传，画幅按视频场景生效表折算", async () => {
    const { id, shot } = await seedShot("video-params-api");
    await orchestrator.submitVideo(id, {
      shotId: shot.id,
      duration: 6,
      seed: 7,
      size: { clarity: "1k", multiple: 64, ratio: "16:9 横屏" },
    });
    expect(vi.mocked(submitVideoViaApi).mock.calls.at(-1)?.[0]).toMatchObject({
      duration: 6,
      seed: 7,
      // 桩里 video 场景 16:9 / 1k = 1920×1088 —— 必须折视频档，不是图片档的 1280×720。
      size: "1920x1088",
    });
  });

  it("参数缺省 ⇒ 不注入（行为与旧版一致，不回归）", async () => {
    const { id, shot } = await seedShot("video-params-absent");
    await orchestrator.submitVideo(id, { shotId: shot.id });
    const req = vi.mocked(submitVideoViaApi).mock.calls.at(-1)?.[0];
    expect(req?.duration).toBeUndefined();
    expect(req?.seed).toBeUndefined();
    expect(req?.size).toBeUndefined();
  });

  it("尾帧接力：分镜存的 continuityFromShotId 命中已完成片段 ⇒ 尾帧真当本镜首帧", async () => {
    const { id, shot } = await seedShot("tail-relay-hit");
    const state = store.get(id)!;
    state.shots = [
      { ...shot, clipStatus: "done", clipUrl: "file://comfy/prev.mp4", id: "prev_shot" },
      {
        ...shot,
        continuityFromShotId: "prev_shot",
        id: "next_shot",
        imageUrl: "http://img/next.png",
      },
    ];
    vi.mocked(extractRelayFrameDataUrl).mockResolvedValueOnce("data:image/jpeg;base64,TAIL");
    await orchestrator.submitVideo(id, {
      channel: "comfyui",
      shotId: "next_shot",
      useFirstFrame: true,
    });
    expect(vi.mocked(extractRelayFrameDataUrl).mock.calls.at(-1)?.[0]).toBe(
      "file://comfy/prev.mp4",
    );
    expect(vi.mocked(submitVideoViaComfyUI).mock.calls.at(-1)?.[0]).toMatchObject({
      imageDataUrl: "data:image/jpeg;base64,TAIL",
    });
  });

  it("尾帧接力抽帧失败 ⇒ 回落定稿首帧并在回包 continuityNotice 注明（不静默）", async () => {
    const { id, shot } = await seedShot("tail-relay-miss");
    const state = store.get(id)!;
    state.shots = [
      { ...shot, clipStatus: "done", clipUrl: "file://comfy/prev.mp4", id: "prev_shot" },
      {
        ...shot,
        continuityFromShotId: "prev_shot",
        id: "next_shot",
        imageUrl: "http://img/next.png",
      },
    ];
    // 顶部桩默认抽帧返回 null（失败）。
    const r = await orchestrator.submitVideo(id, {
      channel: "comfyui",
      shotId: "next_shot",
      useFirstFrame: true,
    });
    expect(vi.mocked(submitVideoViaComfyUI).mock.calls.at(-1)?.[0]).toMatchObject({
      imageDataUrl: "http://img/next.png",
    });
    expect(asRecord(r)?.continuityNotice).toContain("抽尾帧失败");
  });

  it("接力来源没有已完成片段 ⇒ 不跑抽帧、回包注明回落", async () => {
    const { id, shot } = await seedShot("tail-relay-no-clip");
    const state = store.get(id)!;
    state.shots = [
      { ...shot, id: "prev_shot" },
      { ...shot, continuityFromShotId: "prev_shot", id: "next_shot" },
    ];
    const relay = vi.mocked(extractRelayFrameDataUrl);
    relay.mockClear();
    const r = await orchestrator.submitVideo(id, { channel: "comfyui", shotId: "next_shot" });
    expect(relay).not.toHaveBeenCalled();
    expect(asRecord(r)?.continuityNotice).toContain("尚无已完成片段");
  });
});
