import { describe, expect, it } from "vitest";

import {
  buildScriptMarkdownMessages,
  buildStoryboardMessages,
  parseStoryboard,
} from "~/lib/llm/prompts";
import { BUILTIN_SKILLS } from "~/lib/skills/skills-seed";
import type { Character, Scene, Shot } from "./types";
import { buildShotPrompt } from "./prompt-builder";
import { buildExtractShotsMessages, parseExtractedShots } from "./script-parse";
import {
  buildStoryboardScriptMessages,
  buildStoryboardSystemPrompt,
  normalizeStoryboardShot,
  parseStoryboardShots,
  STORYBOARD_SECTION_LABELS,
  storyboardShotListSchema,
  storyboardShotSchema,
} from "./storyboard-prompt";

const SCENE: Scene = {
  action: "小满爬上天台",
  dialogue: "你来了",
  heading: "场景1 · 天台（黄昏）",
  id: "sc1",
  location: "旧城区天台",
  shotCount: 1,
  time: "黄昏",
};

const CHARACTER: Character = {
  ageGender: "女，20岁",
  appearance: "短发",
  costume: "红裙",
  id: "char_1",
  name: "小满",
  negativePrompt: "低质量",
  params: {},
  personality: "冷静",
  positivePrompt: "",
  styleTags: [],
  temperament: "",
};

const DRAFT_PAYLOAD = JSON.stringify([
  {
    sceneHeading: "场景1 · 天台（黄昏）",
    anchors: {
      ambience: "风声与远处车流",
      geography: "旧城区天台",
      light: "黄昏侧逆光",
      timeOfDay: "黄昏",
      wardrobe: "小满：红裙",
    },
    shotType: "close",
    cameraAngle: "low_angle",
    cameraMove: "dolly",
    screenDirection: "toward-right",
    axisSide: "left",
    description: "小满回头，发梢被风掀起",
    characterNames: ["小满"],
    dialogue: "你来了",
    durationSec: 4.5,
    promptHints: {
      light: "黄昏侧逆光",
      exposure: "压暗背景",
      texture: "赛璐璐二分阴影",
    },
    negativeHints: ["多余手指"],
  },
]);

describe("分批时长预算", () => {
  it("分批时提示词使用本批预算，不把全片目标重复下发成每批目标", () => {
    const messages = buildStoryboardScriptMessages("## 场景1 · 天台\nΔ 小满回头。", [], {
      partLabel: "第 1-2 场",
      batchTargetDurationSec: 18,
      totalTargetDurationSec: 60,
      batchShareLabel: "本批占比约 30%（按字数比例分配，共 3 批，本批 2 场）",
    });
    const system = typeof messages[0]?.content === "string" ? messages[0].content : "";
    const user = typeof messages[1]?.content === "string" ? messages[1].content : "";
    expect(system).toContain("本批目标时长 18 秒");
    expect(system).toContain("全片目标总时长 60 秒");
    expect(system).toContain("不要按全片总时长给本批分配时长");
    expect(user).toContain("本批目标时长：18 秒（全片目标总时长 60 秒）");
    expect(user).toContain("不要按全片总时长分配");
    expect(system).not.toContain("目标总时长 60 秒：各镜 durationSec 之和应接近该目标。");
  });
});

describe("Skill 风格约束进入分镜提示词", () => {
  it("系统提示词与批次用户消息都带 Skill 风格约束", () => {
    const system = buildStoryboardSystemPrompt({ stylePrompt: "3D cel-shaded anime" });
    expect(system).toContain("Skill 风格约束：3D cel-shaded anime");
    const messages = buildStoryboardScriptMessages("## 场景1 · 天台\nΔ 小满回头。", [], {
      partLabel: "第 1 场",
      stylePrompt: "3D cel-shaded anime",
    });
    const user = messages.find((message) => message.role === "user");
    expect(user?.content).toContain("Skill 风格约束：3D cel-shaded anime");
  });
});

describe("分镜三条通道共用同一套字段", () => {
  it("同一份 JSON 经界面拆镜 / 剧本提取 / 结构化 schema 解析后字段集合一致", () => {
    const sceneSplit = parseStoryboard(DRAFT_PAYLOAD)[0]!;
    const extracted = parseExtractedShots(DRAFT_PAYLOAD)[0]!;
    const structured = storyboardShotListSchema.parse(JSON.parse(DRAFT_PAYLOAD))[0]!;
    const expectedKeys = [
      "anchors",
      "axisSide",
      "cameraAngle",
      "cameraMove",
      "characterNames",
      "description",
      "descriptionEn",
      "dialogue",
      "durationSec",
      "negativeHints",
      "promptHints",
      "sceneHeading",
      "screenDirection",
      "shotType",
    ].sort();

    expect(Object.keys(sceneSplit).sort()).toEqual(expectedKeys);
    expect(Object.keys(extracted).sort()).toEqual(expectedKeys);
    expect(Object.keys(structured).sort()).toEqual(expectedKeys);
    expect(sceneSplit).toEqual(extracted);
    expect(sceneSplit).toEqual(structured);
    expect(sceneSplit).toMatchObject({
      anchors: {
        ambience: "风声与远处车流",
        geography: "旧城区天台",
        light: "黄昏侧逆光",
        timeOfDay: "黄昏",
        wardrobe: "小满：红裙",
      },
      cameraAngle: "low_angle",
      cameraMove: "dolly",
      dialogue: "你来了",
      durationSec: 4.5,
      axisSide: "left",
      screenDirection: "toward-right",
      promptHints: { exposure: "压暗背景", light: "黄昏侧逆光", texture: "赛璐璐二分阴影" },
      negativeHints: ["多余手指"],
    });
  });

  it("越界景别与运镜回落默认值，缺失时长补默认时长，容错空元素", () => {
    const draft = normalizeStoryboardShot({
      cameraMove: "whip_pan",
      description: "  画面  ",
      durationSec: "not-a-number",
      shotType: "god_view",
    });
    expect(draft).toMatchObject({
      anchors: {},
      axisSide: undefined,
      cameraAngle: undefined,
      cameraMove: "static",
      description: "画面",
      durationSec: 3,
      promptHints: { exposure: "", light: "", texture: "" },
      screenDirection: undefined,
      shotType: "medium",
    });
    expect(storyboardShotSchema.parse({ description: "特写" })).toMatchObject({
      cameraMove: "static",
      durationSec: 3,
      shotType: "medium",
    });
    expect(parseStoryboardShots("[null]")).toHaveLength(1);
  });

  it("机位角度独立成字段：可组合「低角度特写」，老的 poi / pod 拆回 cameraAngle", () => {
    const combined = normalizeStoryboardShot({
      cameraAngle: "low_angle",
      description: "低角度特写",
      shotType: "close",
    });
    expect(combined.shotType).toBe("close");
    expect(combined.cameraAngle).toBe("low_angle");

    const legacyLow = normalizeStoryboardShot({ shotType: "poi" });
    expect(legacyLow.shotType).toBe("medium");
    expect(legacyLow.cameraAngle).toBe("low_angle");
    const legacyHigh = normalizeStoryboardShot({ shotType: "pod" });
    expect(legacyHigh.cameraAngle).toBe("high_angle");

    expect(normalizeStoryboardShot({ cameraAngle: "无人机视角" }).cameraAngle).toBeUndefined();
  });
});

describe("分镜提示词结构与动画指引", () => {
  it("十段标签全部进入系统提示词，动画项目带运镜与作画术语", () => {
    const prompt = buildStoryboardSystemPrompt({
      projectType: "animation",
      targetDurationSec: 60,
    });
    for (const label of STORYBOARD_SECTION_LABELS) {
      expect(prompt).toContain(label);
    }
    expect(prompt).toContain("cameraMove");
    expect(prompt).toContain("cameraAngle");
    expect(prompt).toContain("low_angle");
    expect(prompt).toContain("durationSec");
    expect(prompt).toContain("screenDirection");
    expect(prompt).toContain("axisSide");
    expect(prompt).toContain("toward-left / toward-right");
    expect(prompt).toContain("left / right");
    expect(prompt).toContain("anchors");
    expect(prompt).toContain("timeOfDay");
    expect(prompt).toContain("同一场景内相邻镜逐字沿用上一镜");
    expect(prompt).toContain("60 秒");
    expect(prompt).toContain("赛璐璐");
    expect(prompt).toContain("线稿");
    expect(prompt).toContain("透视");
    expect(prompt).toContain("预备");
    expect(prompt).toContain("发力");
    expect(prompt).toContain("运镜");
  });

  it("逐幕拆镜消息带项目类型与风格，动画项目系统消息带动画专属指引", () => {
    const [system, user] = buildStoryboardMessages(SCENE, ["小满"], "日系动漫", {
      projectType: "animation",
    });
    expect(system!.content).toContain("赛璐璐");
    expect(user!.content).toContain("动画");
    expect(user!.content).toContain("日系动漫");
    expect(user!.content).toContain("小满");
  });

  it("视觉圣经与已有角色卡进入分镜三通道提示词，冲突时以圣经为准", () => {
    const options = {
      visualBible:
        "人物识别色固定：炼=白底蓝纹道服+旧护具；九条=深蓝道服+三道旧磨痕。场景：道场。禁止：照片写实。",
      negativeExtra: "文字水印",
      characters: [
        {
          name: "炼",
          ageGender: "男，18 岁",
          appearance: "黑色短发",
          costume: "白底蓝纹道服+旧护具",
        },
      ],
    };
    const [scriptSystem, scriptUser] = buildExtractShotsMessages("剧本正文", ["炼"], options);
    const [sceneSystem, sceneUser] = buildStoryboardMessages(SCENE, ["炼"], "日系动漫", options);
    for (const content of [
      scriptSystem?.content,
      scriptUser?.content,
      sceneSystem?.content,
      sceneUser?.content,
    ]) {
      expect(content).toContain("九条=深蓝道服+三道旧磨痕");
      expect(content).toContain("已有角色卡");
      expect(content).toContain("白底蓝纹道服");
      expect(content).toContain("文字水印");
      expect(content).toContain("以圣经为准");
    }
  });

  it("剧本提取消息也带统一字段、目标总时长、基调与动画指引", () => {
    const [system, user] = buildExtractShotsMessages("剧本正文", ["小满"], {
      projectType: "animation",
      tone: "悬疑",
      targetDurationSec: 30,
    });
    expect(system!.content).toContain("cameraMove");
    expect(system!.content).toContain("screenDirection");
    expect(system!.content).toContain("axisSide");
    expect(system!.content).toContain("赛璐璐");
    expect(system!.content).toContain("十段结构");
    expect(system!.content).toContain("项目类型：动画；基调：悬疑");
    expect(system!.content).toContain("镜头语言");
    expect(user!.content).toContain("项目基调：悬疑");
    expect(user!.content).toContain("目标总时长：30 秒");
  });

  it("定向重拆意见进入用户消息，要求修正问题镜头并保持其余镜头连续性", () => {
    const [, user] = buildStoryboardScriptMessages("剧本正文", [], {
      revisionNotes: ["镜头 1→2 机位从轴线 left 侧跳到 right 侧，涉嫌越轴：请保持同一侧"],
    });
    expect(user!.content).toContain("上一版分镜存在以下质量问题");
    expect(user!.content).toContain("涉嫌越轴");
    expect(user!.content).toContain("未涉及镜头的场景锚点、角色与时间连续性保持一致");
  });

  it("同一剧本不同基调的分镜系统提示词不同，且含类型/基调选择镜头语言要求", () => {
    const hot = buildStoryboardSystemPrompt({ projectType: "short_video", tone: "热血" });
    const daily = buildStoryboardSystemPrompt({ projectType: "short_video", tone: "日常" });
    expect(hot).not.toBe(daily);
    expect(hot).toContain("热血");
    expect(daily).toContain("日常");
    expect(hot).toContain("快切");
    expect(daily).toContain("平稳中景");
  });

  it("剧本提取不再硬切 8000 字符，并带批次范围与上一场前情摘要", () => {
    const script = "x".repeat(9000);
    const [, user] = buildExtractShotsMessages(script, [], {
      partLabel: "第 6 场",
      previousSummary: "场景5：前情收束。",
    });
    expect(user!.content).toContain(script);
    expect(user!.content).toContain("本批范围：第 6 场");
    expect(user!.content).toContain("前情摘要（上一场）：场景5：前情收束。");
  });

  it("动画剧本提示词与内置技能种子都带作画术语", () => {
    const [animationSystem] = buildScriptMarkdownMessages(
      { logline: "", tone: "", type: "animation" },
      "灵感",
    );
    expect(animationSystem!.content).toContain("预备");
    expect(animationSystem!.content).toContain("作画");
    const [filmSystem] = buildScriptMarkdownMessages(
      { logline: "", tone: "", type: "micro_film" },
      "灵感",
    );
    expect(filmSystem!.content).not.toContain("动画类型专属要求");
    expect(BUILTIN_SKILLS.some((seed) => seed.slug === "anime-drawing-language")).toBe(true);
  });

  it("镜头提示词按固定前缀 + 十段顺序拼装，动画项目出现运镜、质感与视觉圣经", () => {
    const shot: Pick<Shot, "description" | "shotType"> & {
      cameraMove: "dolly";
      dialogue: string;
      negativeHints: Array<string>;
      promptHints: { exposure: string; light: string; texture: string };
    } = {
      cameraMove: "dolly",
      description: "小满转身",
      dialogue: "你来了",
      negativeHints: ["模糊"],
      promptHints: { exposure: "压暗背景", light: "黄昏侧逆光", texture: "赛璐璐二分阴影" },
      shotType: "close",
    };
    const prompt = buildShotPrompt(shot, SCENE, [CHARACTER], undefined, {
      type: "animation",
      tone: "悬疑",
      visualBible: "统一暖色调胶片",
    });
    const lines = prompt.split("\n");
    expect(lines[0]).toBe("风格基调 | 类型：动画；基调：悬疑");
    expect(lines.slice(1).map((line) => line.split(" | ")[0])).toEqual(
      STORYBOARD_SECTION_LABELS.filter((label) => label !== "避免"),
    );
    expect(prompt).not.toContain("避免");
    expect(prompt).not.toContain("模糊");
    expect(prompt).toContain("推拉移");
    expect(prompt).toContain("赛璐璐");
    expect(prompt).toContain("小满");
    expect(prompt.split("统一暖色调胶片").length - 1).toBe(1);
  });
});
