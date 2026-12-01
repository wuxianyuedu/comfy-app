import { describe, it, expect } from "vitest";
import type { LLMConfigView } from "~/lib/llm/types";
import {
  channelOptionValue,
  channelProviderLabel,
  channelSelectionDisplayValue,
  parseChannelOption,
  effectiveModelError,
  resolveChannelSelection,
} from "./channel-options";

function makeConfig(patch: Partial<LLMConfigView> = {}): LLMConfigView {
  return {
    provider: "remote",
    baseUrl: "https://api.example.com/v1",
    model: "qwen3:14b",
    temperature: 0.7,
    maxTokens: 2048,
    hasApiKey: true,
    ...patch,
  };
}

describe("channel-options 通道编解码", () => {
  it("本地 / 远端通道编解码互逆，模型名含冒号也不丢", () => {
    for (const value of [
      "local::llama3",
      "remote::qwen3:14b",
      "remote::qwen3:14b-instruct-q4_K_M",
    ]) {
      const { channel, model } = parseChannelOption(value);
      expect(channelOptionValue(channel, model)).toBe(value);
    }
  });
});

describe("没有生效文本模型的门禁（#5471）", () => {
  it("空模型名给出可行动提示；选中或全局配置有效时不拦", () => {
    expect(effectiveModelError("", makeConfig({ model: "" }))).toContain("设置 → 远程模型");
    expect(effectiveModelError("", makeConfig({ model: "agnes-2.5-flash" }))).toBeNull();
    expect(effectiveModelError("remote::agnes-2.5-flash", null)).toBeNull();
    /* 提取会话初值是裸通道名，回落全局模型，不该被误判成没模型。 */
    expect(effectiveModelError("local", makeConfig({ model: "llama3" }))).toBeNull();
    expect(effectiveModelError("remote::", makeConfig({ model: "llama3" }))).toBeNull();
  });
});

describe("channel-options 独立选择与全局配置的换算", () => {
  it("手动选择优先，取所选通道与模型", () => {
    const config = makeConfig({ provider: "local", model: "llama3" });
    expect(resolveChannelSelection("remote::qwen3:14b", config)).toEqual({
      provider: "remote",
      model: "qwen3:14b",
    });
    expect(resolveChannelSelection("local::llama3", config)).toEqual({
      provider: "local",
      model: "llama3",
    });
  });

  it("未手动选择时沿用全局配置；配置缺失按本地兜底", () => {
    expect(resolveChannelSelection("", makeConfig())).toEqual({
      provider: "remote",
      model: "qwen3:14b",
    });
    expect(resolveChannelSelection("", null)).toEqual({
      provider: "local",
      model: "",
    });
  });

  it("脏值（非 local/remote）按本地兜底", () => {
    expect(resolveChannelSelection("tool", makeConfig())).toEqual({
      provider: "local",
      model: "",
    });
    expect(resolveChannelSelection("garbage", null)).toEqual({
      provider: "local",
      model: "",
    });
  });

  it("展示值：已选择回显所选值，未选择跟随全局配置", () => {
    const config = makeConfig({ provider: "local", model: "llama3" });
    expect(channelSelectionDisplayValue("remote::qwen3:14b", config)).toBe("remote::qwen3:14b");
    expect(channelSelectionDisplayValue("", config)).toBe("local::llama3");
    expect(channelSelectionDisplayValue("", makeConfig({ model: "" }))).toBe("");
    expect(channelSelectionDisplayValue("", null)).toBe("");
  });
});

describe("channel-options provider 标签", () => {
  it("本地 / 远端中文标签与全局状态芯片口径一致", () => {
    expect(channelProviderLabel("local")).toBe("本地");
    expect(channelProviderLabel("remote")).toBe("远端");
  });
});
