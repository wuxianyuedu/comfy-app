// @vitest-environment happy-dom
// 分镜 hook 的提示词覆盖行为：AI 润色 / 手改 prompt 不被模板重算
// 冲掉；改描述后清除覆盖并恢复模板派生。
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import type { Scene, Shot } from "~/lib/workshop/types";

vi.mock("~/lib/llm/browser", () => ({
  streamChat: vi.fn(() => Promise.resolve("polished prompt from llm")),
}));
vi.mock("~/components/workshop/LLMContext", () => ({
  useLLM: () => ({ config: { apiKey: "test" }, openSettings: vi.fn() }),
}));
vi.mock("./use-storyboard-extract-flow", () => ({
  useStoryboardExtractFlow: () => ({
    extractChannelValue: "",
    setExtractChannelValue: vi.fn(),
    extractChannel: "",
    extractBusy: false,
    extractProgress: "",
    extractStatus: "",
    extractError: "",
    extractionLog: [],
    hasScript: false,
    handleExtract: vi.fn(),
    handleImportFile: vi.fn(),
  }),
}));

import { useStoryboardPlanner } from "./use-storyboard-planner";
import { streamChat } from "~/lib/llm/browser";

const scene: Scene = {
  id: "sc1",
  heading: "INT. 房间 - 夜",
  location: "房间",
  time: "夜",
  action: "角色推门而入",
  dialogue: "",
  shotCount: 1,
};

const baseShot: Shot = {
  id: "shot1",
  index: 0,
  sceneId: "sc1",
  sceneHeading: scene.heading,
  shotType: "wide",
  description: "角色推门而入",
  characterIds: [],
  prompt: "模板派生提示词",
  negativePrompt: "",
  params: {},
  status: "idle",
};

function makeProps(shots: Array<Shot>, onShotsChange: (s: Array<Shot>) => void) {
  return {
    characters: [],
    generating: false,
    onGenerate: vi.fn(() => Promise.resolve()),
    onShotsChange,
    scenes: [scene],
    shots,
    styles: [],
  };
}

describe("useStoryboardPlanner 提示词覆盖", () => {
  it("polishOne 写回的润色结果保留，不再被模板重算冲掉", async () => {
    const onShotsChange = vi.fn((shots: Array<Shot>) => {
      void shots;
    });
    const { result } = renderHook(() => useStoryboardPlanner(makeProps([baseShot], onShotsChange)));
    await act(async () => {
      await result.current.polishOne(baseShot);
    });
    const updated = onShotsChange.mock.calls[0]?.[0]?.[0];
    expect(streamChat).toHaveBeenCalled();
    expect(updated?.prompt).toBe("polished prompt from llm");
    expect(updated?.promptOverridden).toBe(true);
  });

  it("手改 prompt 后改描述 → 清覆盖并恢复模板派生", () => {
    const onShotsChange = vi.fn((shots: Array<Shot>) => {
      void shots;
    });
    const { result, rerender } = renderHook((props) => useStoryboardPlanner(props), {
      initialProps: makeProps([baseShot], onShotsChange),
    });
    act(() => {
      result.current.updateShot("shot1", { prompt: "手改提示词" });
    });
    const saved = onShotsChange.mock.calls[0]?.[0]?.[0];
    expect(saved?.prompt).toBe("手改提示词");
    expect(saved?.promptOverridden).toBe(true);

    onShotsChange.mockClear();
    rerender(makeProps(saved ? [saved] : [], onShotsChange));
    act(() => {
      result.current.updateShot("shot1", { description: "换了一个全新描述" });
    });
    const reset = onShotsChange.mock.calls[0]?.[0]?.[0];
    expect(reset?.promptOverridden).toBe(false);
    expect(reset?.prompt).not.toBe("手改提示词");
    expect(reset?.prompt).toContain("换了一个全新描述");
  });
});
