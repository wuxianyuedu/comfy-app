// 剧本正文 → 场景数组：标题识别（Markdown / 中文数字 / 内外景标记）、地点与时段提取（开放词表）、
// 解析告警。最后的「真实 LLM 剧本」夹具是本机 qwen3:14b 走 workshop_generate_script 实跑产出的原文，
// 旧解析器把它切成了 14 个假场景（标题硬切 12 字、地点时段全「未指定」）。
import { describe, expect, it } from "vitest";
import {
  extractBodyField,
  extractLocationTime,
  matchSceneHeading,
  parseIdeaToScenes,
  parseScriptToScenes,
} from "./script-scene-parse";

const META = { title: "雨刃", type: "animation" as const, tone: "热血", logline: "道场对决" };

/** 本机 qwen3:14b 生成的剧本原文（逐字复制，只把行尾空白保留为原文形态）。 */
const REAL_LLM_SCRIPT = `# 漫剧剧本：《雨刃》

---

场景1 · 雨夜对峙
**地点**：破败道场 / **时间**：深夜 / **景别**：全景（背景美术透视：倾斜的屋檐与雨帘）

Δ 暴雨倾泻（线稿粗细变化：雨滴轮廓由细线勾勒至重墨晕染）
Δ 炼（白衣剑士）单膝跪地，剑尖抵地，左手扶额（赛璐璐二分阴影：面部轮廓冷调青灰）
Δ 九条（黑衣剑士）立于对面，长发被雨浸透贴在颈侧（动作预备：肩部肌肉轻微绷紧）

**V1 炼**：「你已无路可退。」（台词字幕使用粗体篆书）
**V1 九条**：「剑锋所指，即是归途。」（镜头从下至上仰拍，突出角色孤傲）

Δ 两人剑尖同时弹起（动作发力关键帧：剑刃反射雨光呈金色高光）
Δ 镜头切至中景（运镜意图：横向平移跟随剑锋轨迹）
Δ 九条剑身突然翻转，剑锋指向炼咽喉（线稿粗细变化：剑刃轮廓线骤然加粗）

---

场景2 · 出端面
**地点**：道场中央 / **时间**：瞬时 / **景别**：特写（背景虚化处理）

Δ 炼右臂肌肉突突鼓动（赛璐璐二分阴影：肌肉纹理呈现冷灰与暗红渐变）
Δ 剑鞘突然脱离腰间（动作预备：手腕发力震颤）
Δ 剑身如闪电劈出（动作发力关键帧：剑锋切开雨幕呈锯齿状光纹）

**V1 九条**：「这…是…！」（台词断成三个短促音节，配合镜头快速推近）
Δ 九条剑锋横格（线稿粗细变化：剑刃轮廓线在格挡瞬间变为细线）
Δ 炼剑身突然回旋（运镜意图：360°环绕镜头突显招式诡谲）

Δ 两人剑锋相撞（赛璐璐二分阴影：碰撞瞬间迸发橙红能量光晕）
Δ 镜头拉远（背景美术透视：道场瓦片碎裂呈放射状）
Δ 最终定格：炼剑尖抵住九条咽喉，雨水顺着剑身滴落（画面质感：静止帧中雨滴呈赛璐璐高光）

**V1 炼**：「胜负…已定。」（台词字幕消散于雨幕）

---

**注**：全片采用高对比度色调（赛璐璐二分阴影），动作戏使用「力场线」特效（线稿粗细变化模拟气劲流动），雨夜场景通过「动态模糊+雨滴分层渲染」强化氛围。`;

describe("matchSceneHeading 场景标题识别（Markdown 前缀 / 中文数字 / 内外景）", () => {
  it("认「## 场景一：道场·夜（内景）」这类 LLM 要求写的格式", () => {
    const info = matchSceneHeading("## 场景一：道场·夜（内景）");
    expect(info).not.toBeNull();
    expect(info?.heading).toBe("场景一：道场·夜（内景）");
    expect(info?.tail).toContain("道场·夜");
  });

  it("「第一场」「第 12 场」与「场景十二」都认；普通句子不误判", () => {
    expect(matchSceneHeading("第一场 天台对峙")).not.toBeNull();
    expect(matchSceneHeading("第 12 场 天台")).not.toBeNull();
    expect(matchSceneHeading("场景十二 · 屋顶")).not.toBeNull();
    expect(matchSceneHeading("场地布置妥当")).toBeNull();
    expect(matchSceneHeading("场景中的人物很多")).toBeNull();
    expect(matchSceneHeading("场面混乱")).toBeNull();
  });
});

describe("extractLocationTime 地点 / 时段提取（开放词表）", () => {
  it("括号里是时段 → 取时段；括号里是内景 / 外景 → 按标记算", () => {
    expect(extractLocationTime("外", "旧城区天台(黄昏)")).toMatchObject({
      location: "外·旧城区天台",
      time: "黄昏",
    });
    expect(extractLocationTime("", "：道场（夜）")).toMatchObject({
      location: "道场",
      time: "夜",
    });
    expect(extractLocationTime("", "：道场·夜（内景）")).toMatchObject({
      marker: "内景",
      location: "内景·道场",
      time: "夜",
    });
  });

  it("分隔段里的纯时段（道场·夜 / 道场 / 深夜）；单字时段不拆坏「雨夜对峙」", () => {
    expect(extractLocationTime("", "道场·夜")).toMatchObject({ location: "道场", time: "夜" });
    expect(extractLocationTime("", "道场 / 深夜")).toMatchObject({
      location: "道场",
      time: "深夜",
    });
    expect(extractLocationTime("", "雨夜对峙")).toMatchObject({
      location: "雨夜对峙",
      time: "",
    });
  });

  it("标题写「内景 道场（夜）」：内景先当标记剥掉，再取括号里的时段", () => {
    expect(extractLocationTime("", "内景 道场（夜）")).toMatchObject({
      marker: "内景",
      location: "内景·道场",
      time: "夜",
    });
  });
});

describe("extractBodyField 正文「地点 / 时间」字段", () => {
  it("读 **地点**：… / **时间**：…（加粗可省，到 / 截断）", () => {
    const body = "**地点**：破败道场 / **时间**：深夜 / **景别**：全景（背景美术透视：倾斜的屋檐）";
    expect(extractBodyField(body, "地点")).toBe("破败道场");
    expect(extractBodyField(body, "时间")).toBe("深夜");
    expect(extractBodyField("地点：室内 时间：傍晚", "时间")).toBe("傍晚");
    expect(extractBodyField("没有任何字段", "地点")).toBe("");
  });
});

describe("parseScriptToScenes 剧本正文 → 场景数组 + 解析告警", () => {
  it("真实 LLM 剧本（旧解析器切成 14 个假场景）：解析出 2 个场景，地点与时段全对", () => {
    const { scenes, warnings } = parseScriptToScenes(REAL_LLM_SCRIPT, META);
    expect(scenes).toHaveLength(2);
    expect(warnings).toEqual([]);
    const [first, second] = scenes;
    expect(first?.heading).toBe("场景1 · 雨夜对峙");
    expect(first?.location).toBe("破败道场");
    expect(first?.time).toBe("深夜");
    expect(first?.action).toContain("暴雨倾泻");
    expect(second?.heading).toBe("场景2 · 出端面");
    expect(second?.location).toBe("道场中央");
    expect(second?.time).toBe("瞬时");
    expect(second?.action).toContain("剑鞘突然脱离腰间");
  });

  it("## 场景一：道场·夜（内景） / ## 场景二：屋顶（黄昏）——中文数字标题、地点时段齐全、无告警", () => {
    const script = `## 场景一：道场·夜（内景）

雨打在道场的木窗上。

## 场景二：屋顶（黄昏）

两人在屋脊上对峙。`;
    const { scenes, warnings } = parseScriptToScenes(script, META);
    expect(scenes).toHaveLength(2);
    expect(warnings).toEqual([]);
    expect(scenes[0]?.heading).toBe("场景一：道场·夜（内景）");
    expect(scenes[0]?.location).toBe("内景·道场");
    expect(scenes[0]?.time).toBe("夜");
    expect(scenes[1]?.location).toBe("屋顶");
    expect(scenes[1]?.time).toBe("黄昏");
  });

  it("缺时段 / 缺地点的场景进 parseWarnings（点名场景与缺什么）", () => {
    const script = `场景1 · 天台（黄昏）
Δ 小满推门。

场景2 · 街道
Δ 她跑出去。`;
    const { scenes, warnings } = parseScriptToScenes(script, META);
    expect(scenes).toHaveLength(2);
    expect(scenes[0]).toMatchObject({ location: "天台", time: "黄昏" });
    expect(scenes[1]).toMatchObject({ location: "街道", time: "未指定" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("场景「场景2 · 街道」");
    expect(warnings[0]).toContain("时段");
  });

  it("完全没有场景标题：按空行切段并给出「未识别到场景标题」告警（地点提示词兜底）", () => {
    const script = `第一段：夜里很安静。

第二段：她在咖啡馆里等。`;
    const { scenes, warnings } = parseScriptToScenes(script, META);
    expect(scenes).toHaveLength(2);
    expect(scenes[0]?.heading).toBe("场景1 · 第一段：夜里很安静。");
    expect(scenes[1]?.location).toBe("咖啡馆");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("未识别到场景标题");
    expect(warnings[0]).toContain("2 段");
  });

  it("单句短想法仍按三幕模板扩写（3 场、无告警）", () => {
    const { scenes, warnings } = parseScriptToScenes("一只猫在屋顶等主人回家", META);
    expect(scenes).toHaveLength(3);
    expect(warnings).toEqual([]);
    expect(scenes[0]?.heading).toBe("场景1 · 开端");
  });

  it("「1-1 场景 外 旧城区天台(黄昏)」旧格式照常解析（内外景标记 + 括号时段）", () => {
    const { scenes, warnings } = parseScriptToScenes(
      `1-1 场景 外 旧城区天台(黄昏)\nΔ 小满爬上天台。`,
      META,
    );
    expect(scenes).toHaveLength(1);
    expect(scenes[0]).toMatchObject({ location: "外·旧城区天台", time: "黄昏" });
    expect(warnings).toEqual([]);
  });

  it("parseIdeaToScenes 仍返回场景数组（兼容入口）", () => {
    const scenes = parseIdeaToScenes(REAL_LLM_SCRIPT, META);
    const direct = parseScriptToScenes(REAL_LLM_SCRIPT, META).scenes;
    /* id 是每次解析新生成的，比对时抹掉。 */
    expect(scenes.map((scene) => ({ ...scene, id: "" }))).toEqual(
      direct.map((scene) => ({ ...scene, id: "" })),
    );
  });
});
