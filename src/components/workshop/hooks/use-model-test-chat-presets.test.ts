import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_CHAT_PARAMETERS } from "../model-test-config";
import { useModelTestChatPresets } from "./use-model-test-chat-presets";

describe("useModelTestChatPresets", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("保存、应用、删除预设并持久化到 browser-storage", () => {
    const { result } = renderHook(() => useModelTestChatPresets());
    const parameters = {
      ...DEFAULT_CHAT_PARAMETERS,
      systemPrompt: "只回复 pong",
      temperature: 0.2,
    };
    act(() => {
      result.current.savePreset("严格模式", parameters);
    });
    expect(result.current.presets).toHaveLength(1);
    const id = result.current.presets[0]?.id;
    if (id === undefined) {
      throw new Error("预设未写入");
    }
    expect(result.current.applyPreset(id)).toEqual(parameters);
    expect(window.localStorage.getItem("comfyapp:model-test-chat-presets:v1")).toContain(
      "严格模式",
    );
    act(() => {
      result.current.deletePreset(id);
    });
    expect(result.current.presets).toEqual([]);
  });
});
