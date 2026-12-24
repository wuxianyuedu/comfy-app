// 视觉评审模型选择：只认显式声明图片输入的启用模型；没有就返回 null，不回落主文本模型。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getLLMConfig } = vi.hoisted(() => ({
  getLLMConfig: vi.fn<() => Promise<unknown>>(),
}));
vi.mock("./server-config", () => ({
  getLLMConfig,
  describeFetchFailure: vi.fn(() => ""),
}));

import { getVisionLLMConfig } from "./server-calls";
import type { LLMConfig, RemoteModelEntry } from "./types";
import { isVisionCapableModel, pickVisionModelName } from "./vision-model";

const cfg = (extraModels: Array<RemoteModelEntry> | null = null): LLMConfig => ({
  provider: "remote",
  baseUrl: "https://main.example/v1",
  model: "text-main",
  extraModels,
  apiKey: "main-key",
  temperature: 0.7,
  maxTokens: 2048,
});

const entry = (over: Partial<RemoteModelEntry> = {}): RemoteModelEntry => ({
  name: "gpt-4o",
  kind: "chat",
  inputTypes: ["text", "image"],
  outputTypes: ["text"],
  enabled: true,
  ...over,
});

beforeEach(() => {
  getLLMConfig.mockReset();
});

describe("isVisionCapableModel", () => {
  it("显式图片输入 + 文本输出 → 可视觉评审", () => {
    expect(isVisionCapableModel(entry())).toBe(true);
  });

  it("没有图片输入 / 停用 / 图片或视频用途（无文本输出）→ 不可视觉评审", () => {
    expect(isVisionCapableModel(entry({ inputTypes: ["text"] }))).toBe(false);
    expect(isVisionCapableModel(entry({ enabled: false }))).toBe(false);
    expect(isVisionCapableModel(entry({ kind: "image", outputTypes: ["image"] }))).toBe(false);
    expect(isVisionCapableModel(entry({ kind: "video", outputTypes: ["video"] }))).toBe(false);
    expect(isVisionCapableModel(entry({ inputTypes: null, kind: null }))).toBe(false);
  });

  it("未标 outputTypes 时按 kind 推断：chat 可，image/video 不可", () => {
    expect(isVisionCapableModel(entry({ outputTypes: null, kind: "chat" }))).toBe(true);
    expect(isVisionCapableModel(entry({ outputTypes: null, kind: "image" }))).toBe(false);
  });
});

describe("pickVisionModelName", () => {
  it("没有显式图片输入模型 → null，不回落主文本模型", () => {
    const config = cfg([
      { name: "text-main", kind: "chat", inputTypes: ["text"], outputTypes: ["text"] },
    ]);
    expect(pickVisionModelName(config)).toBeNull();
  });

  it("从候选里挑第一枚具备图像输入的启用模型", () => {
    const config = cfg([
      { name: "text-main", kind: "chat", inputTypes: ["text"], outputTypes: ["text"] },
      entry({ name: "vision-a" }),
      entry({ name: "vision-b" }),
    ]);
    expect(pickVisionModelName(config)).toBe("vision-a");
  });

  it("显式 visionModel：命中且具备能力才用，不具备或不在候选里 → null", () => {
    const config = cfg([
      entry({ name: "vision-a" }),
      entry({ name: "text-b", inputTypes: ["text"] }),
    ]);
    expect(pickVisionModelName(config, { visionModel: "vision-a" })).toBe("vision-a");
    expect(pickVisionModelName(config, { visionModel: "text-b" })).toBeNull();
    expect(pickVisionModelName(config, { visionModel: "unknown-model" })).toBeNull();
  });
});

describe("getVisionLLMConfig", () => {
  it("没有可用视觉模型 → 返回 null", async () => {
    getLLMConfig.mockResolvedValue(cfg([entry({ name: "text-only", inputTypes: ["text"] })]));
    await expect(getVisionLLMConfig({ taskType: "review" })).resolves.toBeNull();
  });

  it("命中视觉模型 → 切换 model 并带回该条目的连接参数", async () => {
    getLLMConfig.mockResolvedValue(
      cfg([
        entry({
          name: "vision-a",
          baseUrl: "https://vision.example/v1",
          apiKey: "vision-key",
          apiFormat: "responses",
        }),
      ]),
    );
    const resolved = await getVisionLLMConfig({ taskType: "review" });
    expect(resolved).toMatchObject({
      model: "vision-a",
      baseUrl: "https://vision.example/v1",
      apiKey: "vision-key",
      apiFormat: "responses",
    });
  });
});
