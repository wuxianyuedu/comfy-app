import { describe, expect, it } from "vitest";
import {
  buildCharacterFromBriefMessages,
  buildCharacterMessages,
  buildReviewMessages,
  STORYBOARD_SYSTEM,
  buildScriptMarkdownMessages,
  buildScriptReviewMessages,
  buildScriptRevisionMessages,
  buildShotImageReviewMessages,
  buildShotRepromptMessages,
  buildStoryboardMessages,
  buildWorkflowNoteTranslateMessages,
  parseCharacter,
  parseCharacterFull,
  parseStoryboard,
} from "./prompts";

/* prompts.ts 是「模型输出 → 结构化数据」的唯一边界，两个地方最容易出事：
 *   ① 模型不听话（带代码围栏、带前言、字段名写错、给了越界景别）
 *   ② 值不是字符串（对象 / 数组 / null）—— 直接拼进模板会得到 `[object Object]`
 * 所以用例全部走「不听话的模型」这条线。 */

describe("buildWorkflowNoteTranslateMessages（#4963）", () => {
  it("系统提示要求保留技术标识符，用户消息就是 note 正文", () => {
    const [system, user] = buildWorkflowNoteTranslateMessages("Load MiniMax H3 with enable_lora.");
    expect(system!.role).toBe("system");
    expect(system!.content).toContain("中文");
    expect(system!.content).toContain("原样保留");
    expect(user!.role).toBe("user");
    expect(user!.content).toBe("Load MiniMax H3 with enable_lora.");
  });
});

describe("buildScriptMarkdownMessages", () => {
  it("项目类型 / 基调 / 梗概 / 灵感都进 user 消息，system 是剧本规范", () => {
    const [system, user] = buildScriptMarkdownMessages(
      { type: "micro_film", tone: "悬疑", logline: "一句话梗概" },
      "一段灵感",
    );
    expect(system!.role).toBe("system");
    expect(system!.content).toContain("剧本 Markdown");
    expect(user!.content).toContain("悬疑");
    expect(user!.content).toContain("一句话梗概");
    expect(user!.content).toContain("一段灵感");
  });

  it("基调与梗概留空时用可读占位，不留下空行或 undefined", () => {
    const [, user] = buildScriptMarkdownMessages(
      { type: "micro_film", tone: "", logline: "" },
      "idea",
    );
    expect(user!.content).not.toContain("undefined");
    expect(user!.content).toContain("未指定");
    expect(user!.content).toContain("无");
  });

  it("项目标题 / 视觉圣经 / 负面清单 / 已有角色卡进入提示词，要求沿用标题与圣经", () => {
    const [system, user] = buildScriptMarkdownMessages(
      {
        title: "炼与九条",
        type: "animation",
        tone: "热血",
        logline: "道场对决",
        visualBible:
          "人物识别色固定：炼=白底蓝纹道服+旧护具；九条=深蓝道服+三道旧磨痕。场景：道场。禁止：照片写实。",
        negativeExtra: "文字水印",
      },
      "一段灵感",
      {
        characters: [
          {
            name: "炼",
            ageGender: "男，18 岁",
            appearance: "黑色短发",
            costume: "白底蓝纹道服+旧护具",
          },
        ],
      },
    );
    expect(system!.content).toContain("项目标题（会话标题）");
    expect(system!.content).toContain("不得另起标题");
    expect(system!.content).toContain("以圣经为准");
    expect(user!.content).toContain("项目标题：炼与九条");
    expect(user!.content).toContain("炼=白底蓝纹道服+旧护具");
    expect(user!.content).toContain("九条=深蓝道服+三道旧磨痕");
    expect(user!.content).toContain("场景");
    expect(user!.content).toContain("禁止项");
    expect(user!.content).toContain("文字水印");
    expect(user!.content).toContain("已有角色卡");
    expect(user!.content).toContain("黑色短发");
  });
});

describe("buildCharacterMessages", () => {
  it("只带已有信息，空字段不占位", () => {
    const [, user] = buildCharacterMessages({
      name: "阿离",
      appearance: "短发",
    });
    expect(user!.content).toContain("阿离");
    expect(user!.content).toContain("短发");
    expect(user!.content).not.toContain("服装");
  });

  it("信息全空时给出兜底指令，而不是发一条空消息", () => {
    const [, user] = buildCharacterMessages({ name: "" });
    const content = user?.content;
    if (typeof content !== "string") {
      throw new Error("user.content 不是字符串");
    }
    expect(content.trim()).toBe("请帮我设计一个原创角色");
  });

  it("风格标签用顿号连接", () => {
    const [, user] = buildCharacterMessages({
      name: "x",
      styleTags: ["a", "b"],
    });
    expect(user!.content).toContain("a、b");
  });
});

describe("parseCharacter", () => {
  it("从带围栏与前后文的输出里取出三个字段", () => {
    const got = parseCharacter(
      '好的，这是结果：\n```json\n{"appearance":"高个子","costume":"风衣","personality":"冷静"}\n```\n希望有帮助',
    );
    expect(got).toEqual({
      appearance: "高个子",
      costume: "风衣",
      personality: "冷静",
    });
  });

  it("缺字段补空串，不产出 undefined", () => {
    expect(parseCharacter('{"appearance":"只有外貌"}')).toEqual({
      appearance: "只有外貌",
      costume: "",
      personality: "",
    });
  });

  it("字段值是对象 / 数组时序列化为 JSON 文本，不产出 [object Object]", () => {
    const got = parseCharacter(
      '{"appearance":{"hair":"黑色"},"costume":["风衣","靴子"],"personality":null}',
    );
    expect(got.appearance).toBe('{"hair":"黑色"}');
    expect(got.costume).toBe('["风衣","靴子"]');
    expect(got.personality).toBe("");
    expect(JSON.stringify(got)).not.toContain("[object Object]");
  });

  it("输出完全不是 JSON 时抛错（调用方据此走失败分支）", () => {
    expect(() => parseCharacter("模型今天不想说话")).toThrow();
  });
});

describe("parseCharacterFull", () => {
  it("角色名为空时用「未命名角色」兜底", () => {
    const got = parseCharacterFull('{"appearance":"a","costume":"b","personality":"c"}');
    expect(got.name).toBe("未命名角色");
  });

  it("带名字时原样保留", () => {
    expect(parseCharacterFull('{"name":"阿离"}').name).toBe("阿离");
  });

  it("名字给了非字符串也归一成字符串", () => {
    expect(parseCharacterFull('{"name":123}').name).toBe("123");
  });
});

describe("buildStoryboardMessages", () => {
  it("导出的系统提示词包含十段结构标签", () => {
    for (const label of [
      "画幅",
      "参考",
      "主体位置",
      "空间",
      "动作",
      "光线",
      "曝光",
      "质感",
      "声音",
      "避免",
    ]) {
      expect(STORYBOARD_SYSTEM).toContain(label);
    }
  });

  it("场景信息与角色名单进 user 消息", () => {
    const [, user] = buildStoryboardMessages(
      {
        heading: "场景1",
        location: "天台",
        time: "夜",
        action: "奔跑",
        dialogue: "快跑",
      },
      ["阿离", "老张"],
      "写实",
    );
    expect(user!.content).toContain("天台");
    expect(user!.content).toContain("阿离、老张");
    expect(user!.content).toContain("写实");
  });

  it("无角色 / 无风格时给出可读占位", () => {
    const [, user] = buildStoryboardMessages(
      { heading: "h", location: "l", time: "t", action: "a", dialogue: "d" },
      [],
    );
    expect(user!.content).toContain("（无）");
    expect(user!.content).toContain("默认");
    expect(user!.content).not.toContain("undefined");
  });
});

describe("parseStoryboard", () => {
  it("合法景别原样保留，并补齐台词 / 运镜 / 时长等统一字段", () => {
    const got = parseStoryboard(
      '[{"shotType":"close","cameraMove":"zoom","description":"特写","characterNames":["阿离"],"dialogue":"走","durationSec":2}]',
    );
    expect(got[0]).toMatchObject({
      cameraMove: "zoom",
      characterNames: ["阿离"],
      description: "特写",
      dialogue: "走",
      durationSec: 2,
      shotType: "close",
    });
  });

  it("越界景别回落到 medium（不把非法值透给下游）", () => {
    const got = parseStoryboard('[{"shotType":"god_view","description":"d"}]');
    expect(got[0]!.shotType).toBe("medium");
  });

  it("characterNames 不是数组时归一为空数组", () => {
    expect(
      parseStoryboard('[{"shotType":"wide","characterNames":"阿离"}]')[0]!.characterNames,
    ).toEqual([]);
  });

  it("characterNames 元素统一转字符串（下游按名字匹配角色卡）", () => {
    const got = parseStoryboard('[{"shotType":"wide","characterNames":[1,{"n":"x"},null]}]');
    expect(got[0]!.characterNames).toEqual(["1", "[object Object]", "null"]);
  });

  it("数组元素是 null / 非对象时不崩，产出可读兜底", () => {
    const got = parseStoryboard('[null,{"description":"d"}]');
    expect(got).toHaveLength(2);
    expect(got[0]!.shotType).toBe("medium");
    expect(got[0]!.description).toBe("");
  });

  it("输出不是数组时抛错", () => {
    expect(() => parseStoryboard('{"shotType":"wide"}')).toThrow(/数组/);
  });

  it("空数组合法（模型判断该场景没镜头）", () => {
    expect(parseStoryboard("[]")).toEqual([]);
  });
});

describe("buildCharacterFromBriefMessages", () => {
  it("brief 原样进 user 消息", () => {
    const [, user] = buildCharacterFromBriefMessages("一个夜班出租车司机");
    expect(user!.content).toBe("一个夜班出租车司机");
  });
});

describe("buildReviewMessages", () => {
  const ctx = {
    title: "夜班车",
    type: "微电影",
    tone: "冷峻",
    logline: "司机与乘客",
    scriptExcerpt: "Δ 司机点烟",
  };
  it("system 是评审规范；user 带创作上下文 + 待评审内容 + 实体名", () => {
    const [system, user] = buildReviewMessages("分镜镜头", "空荡的路", ctx);
    expect(system!.role).toBe("system");
    expect(system!.content).toContain("质检评审");
    expect(user!.content).toContain("夜班车");
    expect(user!.content).toContain("冷峻");
    expect(user!.content).toContain("司机点烟");
    expect(user!.content).toContain("【待评审的分镜镜头】");
    expect(user!.content).toContain("空荡的路");
  });
  it("空字段兜底（未命名 / 未指定 / 无）", () => {
    const [, user] = buildReviewMessages("角色卡", "设定", {
      title: "",
      type: "",
      tone: "",
      logline: "",
      scriptExcerpt: "",
    });
    expect(user!.content).toContain("未命名");
    expect(user!.content).toContain("剧本节选：\n（无）");
  });

  it("给 rubric 文本 → system 追加评分要求（scores 形状 + 锚点）；不给 → 不出现", () => {
    const [plain] = buildReviewMessages("分镜镜头", "x", ctx);
    expect(plain!.content).not.toContain("评分量表");
    const [scored] = buildReviewMessages(
      "分镜镜头",
      "x",
      ctx,
      "- 主体（subject）：评主体。1=差；5=好",
    );
    expect(scored!.content).toContain("评分量表");
    expect(scored!.content).toContain("scores");
    expect(scored!.content).toContain("1=差");
  });
});

describe("buildScriptReviewMessages", () => {
  const ctx = {
    title: "夜班车",
    type: "微电影",
    tone: "冷峻",
    logline: "司机与乘客",
    scriptExcerpt: "",
  };
  it("system 是剧本评审规范；user 带项目信息与完整剧本", () => {
    const [system, user] = buildScriptReviewMessages("## 场景1", ctx);
    expect(system!.content).toContain("剧本质检评审");
    expect(user!.content).toContain("夜班车");
    expect(user!.content).toContain("【待评审的剧本】");
    expect(user!.content).toContain("## 场景1");
  });
  it("rubric 文本进 system；空剧本不产出 undefined", () => {
    const [, user] = buildScriptReviewMessages("", ctx, "- 结构（structure）：x。1=a；5=b");
    expect(user!.content).toContain("（空）");
    const [system] = buildScriptReviewMessages("s", ctx, "- 结构（structure）：x。1=a；5=b");
    expect(system!.content).toContain("structure");
  });
});

describe("buildScriptRevisionMessages", () => {
  const ctx = {
    title: "夜班车",
    type: "微电影",
    tone: "冷峻",
    logline: "司机与乘客",
    scriptExcerpt: "",
  };
  it("system 是定向改写规范；user 带当前剧本 + 缺陷 + 低分维度（带依据）+ 建议", () => {
    const [system, user] = buildScriptRevisionMessages(
      "## 场景1",
      {
        issues: ["高潮缺失"],
        suggestion: "补一场对峙",
        lowScores: [
          { key: "structure", score: 2, note: "无高潮" },
          { key: "pacing", score: 3, note: "推进平" },
        ],
      },
      ctx,
    );
    expect(system!.content).toContain("剧本打磨助手");
    expect(user!.content).toContain("夜班车");
    expect(user!.content).toContain("【当前剧本】");
    expect(user!.content).toContain("## 场景1");
    expect(user!.content).toContain("- 高潮缺失");
    expect(user!.content).toContain("- structure：2 分（无高潮）");
    expect(user!.content).toContain("- pacing：3 分（推进平）");
    expect(user!.content).toContain("补一场对峙");
  });
  it("无缺陷 / 无低分维度 / 无建议 → 可读占位，不产出 undefined", () => {
    const [, user] = buildScriptRevisionMessages(
      "",
      { issues: [], suggestion: "", lowScores: [] },
      ctx,
    );
    expect(user!.content).toContain("（空）");
    expect(user!.content).toContain("（未逐条列出）");
    expect(user!.content).toContain("（本判定未带维度评分）");
    expect(user!.content).toContain("（无）");
    expect(user!.content).not.toContain("undefined");
  });
});

describe("buildShotRepromptMessages", () => {
  const ctx = {
    title: "",
    type: "动画",
    tone: "温暖",
    logline: "",
    scriptExcerpt: "旁白",
  };
  it("原提示词 + 缺陷清单 + 建议都进 user，system 是改写规范", () => {
    const [system, user] = buildShotRepromptMessages(
      "一个人走路",
      { issues: ["太含混", "缺光线"], suggestion: "补主体动作" },
      ctx,
    );
    expect(system!.content).toContain("提示词改写助手");
    expect(user!.content).toContain("一个人走路");
    expect(user!.content).toContain("- 太含混");
    expect(user!.content).toContain("- 缺光线");
    expect(user!.content).toContain("补主体动作");
  });
  it("无缺陷 / 无建议 → 占位文案，不抛", () => {
    const [, user] = buildShotRepromptMessages("p", { issues: [], suggestion: "" }, ctx);
    expect(user!.content).toContain("（未逐条列出）");
    expect(user!.content).toContain("【改进建议】（无）");
  });
});

describe("buildShotImageReviewMessages（P8-2 多模态）", () => {
  it("user 消息用内容块数组：文本上下文在前，图在后（镜头图 + 定妆照都进 image_url）", () => {
    const msgs = buildShotImageReviewMessages({
      imageUrl: "/shot.png",
      portraitUrls: ["/p1.png", "/p2.png"],
      prompt: "雨中司机",
      shotType: "中景",
      characterNames: ["司机"],
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe("system");
    const user = msgs[1]!;
    expect(user.role).toBe("user");
    const content = user.content;
    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) {
      throw new Error("user.content 不是内容块数组");
    }
    // 首块是文本上下文（含提示词与景别）
    const first = content[0];
    if (first?.type !== "text") {
      throw new Error("首块不是文本内容");
    }
    expect(first).toMatchObject({ type: "text" });
    expect(first.text).toContain("雨中司机");
    expect(first.text).toContain("中景");
    // 之后是图块：镜头图 + 两张定妆照
    const imageUrls = content.flatMap((p) => (p.type === "image_url" ? [p.image_url.url] : []));
    expect(imageUrls).toEqual(["/shot.png", "/p1.png", "/p2.png"]);
  });

  it("没有定妆照时只带镜头图一张", () => {
    const content = buildShotImageReviewMessages({
      imageUrl: "/shot.png",
      portraitUrls: [],
      prompt: "x",
      shotType: "",
      characterNames: [],
    })[1]?.content;
    if (!Array.isArray(content)) {
      throw new Error("user.content 不是内容块数组");
    }
    const imageUrls = content.flatMap((p) => (p.type === "image_url" ? [p.image_url.url] : []));
    expect(imageUrls).toEqual(["/shot.png"]);
  });

  it("传生图 rubric 文本时，system 追加维度评分要求", () => {
    const content = buildShotImageReviewMessages(
      {
        imageUrl: "/s",
        portraitUrls: [],
        prompt: "x",
        shotType: "",
        characterNames: [],
      },
      "维度要求文本",
    )[0]?.content;
    if (typeof content !== "string") {
      throw new Error("system 消息内容不是字符串");
    }
    expect(content).toContain("维度要求文本");
  });
});
