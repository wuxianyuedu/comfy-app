import { describe, expect, it } from "vitest";

import { parseIdeaToScenes, parseIdeaToScenesDetailed } from "./script-parser";

describe("script-parser 场景标题解析", () => {
  it("能解析 LLM 要求的“## 场景N · 地点（时间）”并提取地点/时段", () => {
    const { scenes, parseWarnings } = parseIdeaToScenesDetailed(
      "# 出端之刃·审计样片\n\n## 场景一：道场·夜（内景）\n\n雨打在道场的木窗上…\n\n## 场景二 · 天台（黄昏）\n\n风吹过天台。",
      { title: "t", type: "short_video", tone: "", logline: "" },
    );

    expect(parseWarnings).toEqual([]);
    expect(scenes).toHaveLength(2);
    expect(scenes[0]?.heading).toBe("场景一：道场·夜（内景）");
    expect(scenes[0]?.location).toBe("道场");
    expect(scenes[0]?.time).toBe("夜");
    expect(scenes[0]?.action).toContain("雨打在道场的木窗上");
    expect(scenes[1]?.heading).toBe("场景二 · 天台（黄昏）");
    expect(scenes[1]?.location).toBe("天台");
    expect(scenes[1]?.time).toBe("黄昏");
  });

  it("兼容旧的阿拉伯数字场景标题", () => {
    const scenes = parseIdeaToScenes("场景1 开端\n\n动作一\n\n场景2 发展\n\n动作二", {
      title: "t",
      type: "short_video",
      tone: "",
      logline: "",
    });
    expect(scenes).toHaveLength(2);
    expect(scenes[0]?.heading).toContain("场景1");
  });
});
