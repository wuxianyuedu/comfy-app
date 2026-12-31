import { describe, expect, it } from "vitest";

import {
  compileCharacterModelPrompt,
  compileShotModelPrompt,
  NATURAL_QUALITY_PREFIX,
  resolveShotModelPrompt,
  TAG_QUALITY_PREFIX,
} from "./prompt-compiler";
import type { Character, Shot } from "./types";

const shot: Shot = {
  id: "s1",
  index: 1,
  sceneId: "sc1",
  sceneHeading: "场景1",
  shotType: "close",
  cameraMove: "dolly",
  description: "小满在咖啡馆回头",
  descriptionEn: "silver hair girl, turning head, cafe interior, warm light",
  promptHints: { light: "warm side light", exposure: "", texture: "cel shading" },
  negativeHints: ["extra fingers"],
  dialogue: "你来了",
  characterIds: ["c1"],
  prompt:
    "画幅 | 按成片画幅统一\n参考 | @小满（只取外貌/服装）\n声音 | 环境音；对白已写入 params.dialogue\n避免 | ugly",
  negativePrompt: "lowres",
  params: {},
  status: "idle",
};

const character: Character = {
  id: "c1",
  name: "小满",
  ageGender: "女，20岁",
  appearance: "银白色长发，金色瞳孔",
  appearanceEn: "silver long hair, golden eyes",
  costume: "白色连衣裙",
  costumeEn: "white dress",
  personality: "冷静",
  temperament: "清冷",
  styleTags: ["anime"],
  positivePrompt: "",
  negativePrompt: "",
  params: {},
};

const style = {
  slug: "cel",
  name: "赛璐璐",
  icon: "",
  promptTemplate: "classic cel animation, crisp lineart",
};

describe("prompt-compiler 模型提示词编译", () => {
  it("tag 方言：质量前缀 + 画风触发词前置 + 英文字段 + 构图/运镜，剥离元段", () => {
    const prompt = compileShotModelPrompt({
      characters: [character],
      dialect: "tag",
      meta: { visualBible: "统一暖色调" },
      shot,
      style,
    });
    expect(prompt.startsWith(TAG_QUALITY_PREFIX)).toBe(true);
    expect(prompt).toContain("classic cel animation, crisp lineart");
    expect(prompt).toContain("silver long hair, golden eyes");
    expect(prompt).toContain("white dress");
    expect(prompt).toContain("silver hair girl, turning head, cafe interior, warm light");
    expect(prompt).toContain("close-up shot");
    expect(prompt).toContain("dolly in / out, smooth push-pull");
    expect(prompt).toContain("warm side light, cel shading");
    expect(prompt).not.toContain("画幅");
    expect(prompt).not.toContain("@小满");
    expect(prompt).not.toContain("环境音");
    expect(prompt).not.toContain("你来了");
    expect(prompt).not.toContain("extra fingers");
  });

  it("景别与机位角度同时进模型提示词（低角度特写）", () => {
    const prompt = compileShotModelPrompt({
      dialect: "tag",
      shot: { ...shot, cameraAngle: "low_angle" },
      style,
    });
    expect(prompt).toContain("close-up shot");
    expect(prompt).toContain("low angle shot, looking up");
  });

  it("natural 方言：英文短句，不含 tag 质量前缀", () => {
    const prompt = compileShotModelPrompt({
      characters: [character],
      dialect: "natural",
      meta: { visualBible: "统一暖色调" },
      shot,
      style,
    });
    expect(prompt.startsWith(`${NATURAL_QUALITY_PREFIX}.`)).toBe(true);
    expect(prompt).toContain("classic cel animation, crisp lineart");
    expect(prompt).toContain("silver hair girl, turning head, cafe interior, warm light.");
    expect(prompt).not.toContain("masterpiece");
    expect(prompt).not.toContain("画幅");
    expect(prompt).not.toContain("环境音");
  });

  it("video 方言：只保留画面可见信息（无质量前缀/台词/声音/避免）", () => {
    const prompt = compileShotModelPrompt({
      characters: [character],
      dialect: "video",
      shot,
      style,
    });
    expect(prompt).toContain("silver hair girl, turning head, cafe interior, warm light");
    expect(prompt).toContain("dolly in / out, smooth push-pull");
    expect(prompt).not.toContain("masterpiece");
    expect(prompt).not.toContain("你来了");
    expect(prompt).not.toContain("extra fingers");
  });

  it("无英文描述字段的老草稿回落中文描述（不机器翻译）", () => {
    const legacy = { ...shot, descriptionEn: undefined };
    const prompt = compileShotModelPrompt({ dialect: "natural", shot: legacy });
    expect(prompt).toContain("小满在咖啡馆回头");
  });

  it("显式覆盖（promptOverridden:true）原样保留，只补视觉圣经", () => {
    const overridden = {
      ...shot,
      prompt: "hand written prompt",
      promptOverridden: true,
    };
    const prompt = resolveShotModelPrompt({
      dialect: "tag",
      meta: { visualBible: "统一暖色调" },
      shot: overridden,
    });
    expect(prompt).toBe("hand written prompt, 统一暖色调");
  });

  it("角色 tag / natural 方言与中文回落", () => {
    const tag = compileCharacterModelPrompt({ character, dialect: "tag", style });
    expect(tag.startsWith(TAG_QUALITY_PREFIX)).toBe(true);
    expect(tag).toContain("classic cel animation, crisp lineart");
    expect(tag).toContain("silver long hair, golden eyes");
    expect(tag).toContain("white dress");
    expect(tag).toContain("anime");

    const natural = compileCharacterModelPrompt({ character, dialect: "natural", style });
    expect(natural).toContain("silver long hair, golden eyes");
    expect(natural).not.toContain("masterpiece");

    const legacy = compileCharacterModelPrompt({
      character: {
        ...character,
        appearance: "",
        appearanceEn: "",
        costume: "",
        costumeEn: "",
        styleTags: [],
        positivePrompt: "old prompt",
      },
      dialect: "natural",
    });
    expect(legacy).toContain("old prompt");
    const empty = compileCharacterModelPrompt({
      character: {
        ...character,
        appearance: "",
        appearanceEn: "",
        costume: "",
        costumeEn: "",
        styleTags: [],
        positivePrompt: "",
      },
      dialect: "natural",
    });
    expect(empty).toBe("");
  });

  it("视觉圣经按出场角色分流：镜头只注入出场角色识别色与光线，角色只含自己的识别色", () => {
    const meta = {
      visualBible:
        "赛璐璐二分阴影。人物识别色固定：小满=银白长发；九条=深蓝道服。光线：暖黄顶灯。禁止：照片写实。",
    };
    const other = {
      ...character,
      appearanceEn: "dark blue uniform",
      costumeEn: "dark blue uniform",
      id: "c2",
      name: "九条",
    };
    const shotPrompt = compileShotModelPrompt({
      characters: [character, other],
      dialect: "natural",
      meta,
      shot: { ...shot, characterIds: ["c1"] },
      style,
    });
    expect(shotPrompt).toContain("小满=银白长发");
    expect(shotPrompt).toContain("暖黄顶灯");
    expect(shotPrompt).not.toContain("九条");
    expect(shotPrompt).not.toContain("深蓝道服");
    expect(shotPrompt).not.toContain("照片写实");

    const charPrompt = compileCharacterModelPrompt({ character, dialect: "natural", meta, style });
    expect(charPrompt).toContain("小满=银白长发");
    expect(charPrompt).not.toContain("九条");
    expect(charPrompt).not.toContain("暖黄顶灯");
  });
});
