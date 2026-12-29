// 脸库配置接线：脸库页与服饰库 / 装饰库 / 特效库共用 research 引擎，
// 本文件只给文案、分类与提示词拼法 —— 判据是「引擎收到了脸库这一份配置」。
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FACE_GROUPS } from "./face-presets";

/** 引擎收到的那份配置（只留本文件判据要用的三个字段）。 */
type FaceConfig = {
  buildPrompt: (preset: { prompt: string }) => string;
  negative: () => string;
  presets: ReadonlyArray<unknown>;
};

/** 把引擎拿到的未知值收窄成 `FaceConfig`（判据是「该是函数 / 数组的字段确实是」）。 */
function toFaceConfig(value: unknown): FaceConfig | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const promptFn: unknown = Reflect.get(value, "buildPrompt");
  const negativeFn: unknown = Reflect.get(value, "negative");
  const presetsValue: unknown = Reflect.get(value, "presets");
  if (typeof promptFn !== "function" || typeof negativeFn !== "function") {
    return null;
  }
  if (!Array.isArray(presetsValue)) {
    return null;
  }
  return {
    buildPrompt: (preset) => String(Reflect.apply(promptFn, undefined, [preset])),
    negative: () => String(Reflect.apply(negativeFn, undefined, [])),
    presets: presetsValue,
  };
}

const mocks = vi.hoisted(() => ({ config: null as unknown }));

vi.mock("~/components/studio/research/hooks/use-research-library", () => ({
  useResearchLibrary: (config: unknown) => {
    mocks.config = config;
    return {};
  },
}));
vi.mock("~/components/studio/research/ResearchLibraryView", () => ({
  ResearchLibraryView: ({
    config,
  }: {
    config: {
      category?: string;
      emptyHint?: string;
      groupOf?: (preset: { id: string }) => string;
      groups?: Array<{ key: string }>;
      itemLabel?: string;
      libraryKey?: string;
      view?: string;
    };
  }) => (
    <div
      data-category={config.category}
      data-empty={config.emptyHint}
      data-group-of={config.groupOf?.({ id: "hair-silver" })}
      data-groups={config.groups?.map((group) => group.key).join(",")}
      data-item={config.itemLabel}
      data-key={config.libraryKey}
      data-testid="research-view"
      data-view={config.view}
    />
  ),
}));

const { FaceLibrary } = await import("./FaceLibrary");

describe("FaceLibrary 的引擎接线", () => {
  it("按 research 引擎给的形状传配置：character 分类、face 库键、5 类分类 chip", () => {
    render(<FaceLibrary />);
    const view = screen.getByTestId("research-view");
    expect(view.dataset["category"]).toBe("character");
    expect(view.dataset["key"]).toBe("face");
    expect(view.dataset["view"]).toBe("face");
    expect(view.dataset["item"]).toBe("脸部形象");
    expect(view.dataset["empty"]).toBe("先勾选至少一张脸");
    expect(view.dataset["groups"]).toBe(["all", ...FACE_GROUPS].join(","));
    expect(view.dataset["groupOf"]).toBe("发型");
  });

  it("提示词与负向词走脸库自己的出口（不手抄拼接口径）", () => {
    render(<FaceLibrary />);
    const config = toFaceConfig(mocks.config);
    if (config === null) {
      throw new Error("引擎没收到配置");
    }
    const prompt = config.buildPrompt({ prompt: "anime girl, blue iris" });
    expect(prompt).toContain("anime girl, blue iris");
    expect(config.negative()).toContain("低质量");
    expect(config.presets.length).toBeGreaterThan(100);
  });
});
