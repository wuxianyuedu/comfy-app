// 服务端重算口径：带 promptOverridden 的镜头保留覆盖 prompt，
// negativePrompt 仍按角色 / 风格重算；无标记的镜头照旧由模板派生。
import { describe, expect, it, vi } from "vitest";

import type { Scene, Shot } from "~/lib/workshop/types";
import { characterSchema } from "~/lib/workshop/types";

vi.mock("./repository", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory09(),
);

import { rebuildShotPrompts } from "./orchestrator-core";

const scene: Scene = {
  id: "sc1",
  heading: "INT. 房间 - 夜",
  location: "房间",
  time: "夜",
  action: "角色推门而入",
  dialogue: "",
  shotCount: 1,
};

const character = characterSchema.parse({
  id: "c1",
  name: "小林",
  ageGender: "16 岁男",
  appearance: "短发",
  costume: "校服",
  personality: "冷静",
  temperament: "克制",
  styleTags: [],
  positivePrompt: "short hair",
  negativePrompt: "",
});

const baseShot: Shot = {
  id: "shot1",
  index: 0,
  sceneId: "sc1",
  sceneHeading: scene.heading,
  shotType: "wide",
  description: "角色推门而入",
  characterIds: ["c1"],
  prompt: "模板派生提示词",
  negativePrompt: "旧负面",
  params: {},
  status: "idle",
};

describe("rebuildShotPrompts 覆盖口径", () => {
  it("promptOverridden:true 保留显式 prompt，negativePrompt 仍重算", () => {
    const [rebuilt] = rebuildShotPrompts(
      [{ ...baseShot, prompt: "人工润色后的提示词", promptOverridden: true }],
      [scene],
      [character],
      { type: "animation", title: "测试", tone: "紧张", logline: "" },
    );
    expect(rebuilt?.prompt).toBe("人工润色后的提示词");
    expect(rebuilt?.promptOverridden).toBe(true);
    expect(rebuilt?.negativePrompt).not.toBe("旧负面");
  });

  it("未覆盖的镜头仍由模板重算", () => {
    const [rebuilt] = rebuildShotPrompts([baseShot], [scene], [character], {
      type: "animation",
      title: "测试",
      tone: "紧张",
      logline: "",
    });
    expect(rebuilt?.prompt).toContain("角色推门而入");
    expect(rebuilt?.promptOverridden).toBeUndefined();
  });
});
