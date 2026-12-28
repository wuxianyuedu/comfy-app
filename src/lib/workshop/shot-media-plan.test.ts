/**
 * 镜头生图唯一口径：MCP / 自主 run / 界面共用同一份计划，
 * 同一张分镜的提示词、参考图、负向词与种子必须一致。
 */
import { describe, expect, it } from "vitest";

import { stableShotSeed } from "~/lib/film/shot-consistency";
import { isRecord } from "~/lib/is-record";
import { applyShotRedo } from "~/lib/production/sync";
import {
  planCharacterImage,
  planShotImage,
  resolveShotSeed,
  shotPromptBase,
} from "./shot-media-plan";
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
    expect(a.prompt).toContain("@image_1=texture");
    expect(a.prompt).toContain("不采用人物、场景布局与形状");
    expect(a.negative).toBe("模糊, 文字水印");
    expect(a.referenceImages).toEqual(["https://cdn.example/ref.png"]);
    expect(a.loras).toEqual([{ name: "xiaoman", strength: 0.7 }]);
    expect(a.size).toEqual({ ratio: "16:9 横屏", clarity: "1M", multiple: 64 });
  });

  it("镜头无自带参考图时回落出场角色定妆照，身份注解一并进入提示词", () => {
    const withoutRefs = shotSchema.parse({ ...shot, referenceImages: [], referenceRoles: [] });
    const plan = planShotImage(withoutRefs, [character], meta);
    expect(plan.referenceImages).toEqual(["https://cdn.example/pt1.png"]);
    expect(plan.prompt).toContain("@image_1=identity");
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
    expect(plan.referenceImages).toEqual(["https://cdn.example/custom.png"]);
    expect(plan.prompt).toContain("@image_1=identity");
    expect(plan.prompt).not.toContain("@image_2");
    expect(plan.negative).toBe("模糊, 文字水印");
  });

  it("已润色的 prompt 优先于画面描述；seed 缺省按镜头已存值回落", () => {
    const polished = shotSchema.parse({ ...shot, prompt: "已润色：女孩回眸" });
    expect(shotPromptBase(shot)).toBe("女孩回眸");
    expect(shotPromptBase(polished)).toBe("已润色：女孩回眸");
    expect(planShotImage(polished, [character], meta).seed).toBe(77);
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

  it("gacha 重出换种子：applyShotRedo 清掉已存种子并 rev 自增 ⇒ 下一次计划拿到不同种子", () => {
    const before = planShotImage(shot, [character], meta).seed;
    expect(before).toBe(77);
    const redone = applyShotRedo([shot], shot.id)[0];
    if (!isRecord(redone)) {
      throw new Error("applyShotRedo 应返回镜头记录");
    }
    const nextShot = {
      characterIds: shot.characterIds,
      params: redone.params,
      rev: typeof redone.rev === "number" ? redone.rev : 0,
      sceneHeading: shot.sceneHeading,
      sceneId: shot.sceneId,
    };
    const after = resolveShotSeed(nextShot);
    expect(after).not.toBe(before);
    expect(after).toBe(
      stableShotSeed({
        characterIds: shot.characterIds,
        rev: 1,
        sceneHeading: shot.sceneHeading,
        sceneId: shot.sceneId,
      }),
    );
    /* 连续两次退回（rev 1 → 2）同样换新种子：同一镜连续 gacha 的种子互不相同。 */
    expect(resolveShotSeed({ ...nextShot, params: undefined, rev: 2 })).not.toBe(after);
  });
});

describe("planCharacterImage", () => {
  it("角色定妆照复用统一的视觉圣经与负向词口径", () => {
    const plan = planCharacterImage(character, meta, { seed: 5 });
    expect(plan.seed).toBe(5);
    expect(plan.prompt).toContain("暖色胶片");
    expect(plan.negative).toContain("文字水印");
  });
});
