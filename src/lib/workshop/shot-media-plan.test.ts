/**
 * 镜头生图唯一口径：MCP / 自主 run / 界面共用同一份计划，
 * 同一张分镜的提示词、参考图、负向词与种子必须一致。
 */
import { describe, expect, it } from "vitest";

import { stableShotSeed } from "~/lib/film/shot-consistency";
import { planCharacterImage, planShotImage, shotPromptBase } from "./shot-media-plan";
import { characterSchema, shotSchema } from "./types";

const character = characterSchema.parse({
  id: "c1",
  name: "小满",
  ageGender: "女,20岁",
  appearance: "短发",
  costume: "红裙",
  personality: "活泼",
  temperament: "倔强",
  styleTags: ["厚涂"],
  positivePrompt: "小满，短发红裙",
  negativePrompt: "畸形",
  portraitUrl: "https://cdn.example/pt1.png",
  loraName: "xiaoman",
  loraStrength: 0.7,
});

const shot = shotSchema.parse({
  id: "s1",
  index: 1,
  sceneId: "sc1",
  sceneHeading: "场景1",
  shotType: "medium",
  description: "女孩回眸",
  characterIds: ["c1"],
  prompt: "",
  negativePrompt: "模糊",
  referenceImages: ["https://cdn.example/ref.png"],
  referenceRoles: ["texture"],
  params: { seed: 77, size: { ratio: "16:9 横屏", clarity: "1k", multiple: 64 } },
  status: "idle",
});

const meta = { visualBible: "暖色胶片", negativeExtra: "文字水印" };

describe("planShotImage", () => {
  it("同一镜头多次规划：提示词、负向词、参考图、LoRA 与种子完全一致", () => {
    const a = planShotImage(shot, [character], meta);
    const b = planShotImage(shot, [character], meta);
    expect(a).toEqual(b);
    expect(a.seed).toBe(77);
    expect(a.prompt).toContain("女孩回眸");
    expect(a.prompt).toContain("暖色胶片");
    expect(a.promptDialect.dialect).toBe("natural");
    expect(a.negative).toBe("模糊, 文字水印");
    // 身份参考（定妆照）优先，镜头参考图在后
    expect(a.referenceImages).toEqual([
      "https://cdn.example/pt1.png",
      "https://cdn.example/ref.png",
    ]);
    expect(a.loras).toEqual([{ name: "xiaoman", strength: 0.7 }]);
    expect(a.size).toEqual({ ratio: "16:9 横屏", clarity: "1M", multiple: 64 });
  });

  it("镜头无自带参考图时回落出场角色定妆照，参考注解不进入模型提示词", () => {
    const withoutRefs = shotSchema.parse({ ...shot, referenceImages: [], referenceRoles: [] });
    const plan = planShotImage(withoutRefs, [character], meta);
    expect(plan.referenceImages).toEqual(["https://cdn.example/pt1.png"]);
    expect(plan.prompt).not.toContain("@image_1=identity");
  });

  it("显式入参覆写提示词 / 负向词 / 种子 / 参考图与职责，且追加口径不重复", () => {
    const plan = planShotImage(shot, [character], meta, {
      prompt: "女孩回眸",
      negative: "模糊",
      seed: 99,
      referenceImages: ["https://cdn.example/custom.png"],
      referenceRoles: ["identity"],
    });
    expect(plan.seed).toBe(99);
    // 角色身份参考（定妆照）优先保留，镜头自带参考图在后
    expect(plan.referenceImages).toEqual([
      "https://cdn.example/pt1.png",
      "https://cdn.example/custom.png",
    ]);
    expect(plan.prompt).not.toContain("@image_1=identity");
    expect(plan.negative).toBe("模糊, 文字水印");
  });

  it("已润色的 prompt 优先于画面描述；seed 缺省按镜头已存值回落", () => {
    const polished = shotSchema.parse({
      ...shot,
      prompt: "已润色：女孩回眸",
      promptOverridden: true,
    });
    expect(shotPromptBase(shot)).toBe("女孩回眸");
    expect(shotPromptBase(polished)).toBe("已润色：女孩回眸");
    const plan = planShotImage(polished, [character], meta);
    expect(plan.seed).toBe(77);
    expect(plan.prompt).toContain("已润色：女孩回眸");
  });

  it("tag 方言：质量前缀 + 画风触发词前置 + 英文描述字段，不含十段中文元指令", () => {
    const tagShot = shotSchema.parse({
      ...shot,
      description: "女孩回眸",
      descriptionEn: "silver hair girl, turning head, cafe interior, soft light",
      prompt:
        "画幅 | 按成片画幅统一\n参考 | @小满（只取外貌/服装）\n声音 | 环境音 / 无对白\n避免 | ugly",
      shotType: "close",
    });
    const plan = planShotImage(tagShot, [character], meta, {
      dialectContext: { baseModel: "SDXL" },
      style: {
        slug: "anime",
        name: "动漫",
        icon: "",
        promptTemplate: "anime style, cel shading",
      },
    });
    expect(plan.promptDialect).toMatchObject({ dialect: "tag", source: "inferred" });
    expect(
      plan.prompt.startsWith(
        "masterpiece, high score, great score, absurdres, anime style, cel shading",
      ),
    ).toBe(true);
    expect(plan.prompt).toContain("silver hair girl, turning head, cafe interior, soft light");
    expect(plan.prompt).toContain("close-up shot");
    expect(plan.prompt).not.toContain("画幅");
    expect(plan.prompt).not.toContain("参考 |");
    expect(plan.prompt).not.toContain("声音");
    expect(plan.prompt).not.toContain("避免");
  });

  it("video 方言只保留画面可见信息（英文短句，不含质量前缀与元段）", () => {
    const videoShot = shotSchema.parse({
      ...shot,
      descriptionEn: "a girl turns around in a cafe",
      dialogue: "你来了",
      negativeHints: ["模糊"],
    });
    const plan = planShotImage(videoShot, [character], meta, { promptDialect: "video" });
    expect(plan.promptDialect.dialect).toBe("video");
    expect(plan.prompt).toContain("a girl turns around in a cafe");
    expect(plan.prompt).not.toContain("masterpiece");
    expect(plan.prompt).not.toContain("你来了");
    expect(plan.prompt).not.toContain("模糊");
  });

  it("无已存种子时按角色 + 场景派生稳定种子（与成片首帧同源）", () => {
    const withoutSeed = shotSchema.parse({ ...shot, params: {} });
    const a = planShotImage(withoutSeed, [character], meta);
    const b = planShotImage(withoutSeed, [character], meta);
    expect(a.seed).toBe(b.seed);
    expect(a.seed).toBe(
      stableShotSeed({
        characterIds: withoutSeed.characterIds,
        sceneHeading: withoutSeed.sceneHeading,
        sceneId: withoutSeed.sceneId,
      }),
    );
  });
});

describe("planCharacterImage", () => {
  it("角色定妆照复用统一的视觉圣经与负向词口径，并带立绘约束与竖版默认尺寸", () => {
    const plan = planCharacterImage(character, meta, { seed: 5 });
    expect(plan.seed).toBe(5);
    expect(plan.prompt).toContain("暖色胶片");
    expect(plan.prompt).toContain("full-body standing pose, front view");
    expect(plan.prompt).toContain("single character only, solo");
    expect(plan.prompt).not.toContain("mood:");
    expect(plan.prompt).not.toContain("活泼");
    expect(plan.negative).toContain("文字水印");
    expect(plan.negative).toContain("multiple people");
    expect(plan.promptDialect.dialect).toBe("natural");
    expect(plan.size).toEqual({ ratio: "2:3", clarity: "1M", multiple: 64 });
  });

  it("显式传入提示词时仍补立绘约束；显式尺寸覆盖默认竖版", () => {
    const plan = planCharacterImage(character, meta, {
      prompt: "短发红裙女性",
      size: { ratio: "9:16 竖屏", clarity: "2k", multiple: 64 },
      seed: 6,
    });
    expect(plan.prompt).toContain("短发红裙女性");
    expect(plan.prompt).toContain("character design sheet, character reference sheet");
    expect(plan.size).toEqual({ ratio: "9:16 竖屏", clarity: "2k", multiple: 64 });
  });
});
