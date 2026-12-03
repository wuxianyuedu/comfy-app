/**
 * 特效库的纯函数出口（规范 17 §17.2 ①配置层：常量 + 纯派生，无 React / 副作用）。
 *
 * 首期覆盖 2D 特效的主要门类：元素 / 能量 / 战斗打击 / 天气环境 / 粒子抽象 /
 * 转场与 UI / 风格化 / 后处理 / 魔法自然 / 游戏反馈 / CG 合成。每条预设只描述
 * 「这一种特效长什么样」，统一前缀与负向词在下方收口，避免 66 条各写一份风格词。
 */
import type { ResearchPreset } from "~/components/studio/research/research-preset-types";

export type EffectCategoryKey =
  | "elemental"
  | "energy"
  | "combat"
  | "weather"
  | "particles"
  | "transition"
  | "stylized"
  | "postfx"
  | "magic"
  | "game"
  | "cg";

export type EffectPreset = ResearchPreset & { category: EffectCategoryKey };

export const EFFECT_CATEGORIES: ReadonlyArray<{ key: EffectCategoryKey; label: string }> = [
  { key: "elemental", label: "元素" },
  { key: "energy", label: "能量" },
  { key: "combat", label: "战斗打击" },
  { key: "weather", label: "天气环境" },
  { key: "particles", label: "粒子抽象" },
  { key: "transition", label: "转场与 UI" },
  { key: "stylized", label: "风格化" },
  { key: "postfx", label: "后处理" },
  { key: "magic", label: "魔法自然" },
  { key: "game", label: "游戏反馈" },
  { key: "cg", label: "CG 合成" },
];

/** 分类筛选标签：第一项固定「全部」，与 `ResearchLibraryView` 的 groups 约定一致。 */
export const EFFECT_GROUPS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "all", label: "全部" },
  ...EFFECT_CATEGORIES,
];

export const EFFECT_PREFIX =
  "2D visual effect design sheet, game VFX concept art, cinematic effect, isolated effect element, high contrast, clean silhouette, detailed particles,";

export const EFFECT_SUFFIX =
  "transparent background, centered composition, full effect visible, no character, no text, no watermark";

export const EFFECT_NEGATIVE_PROMPT =
  "photo, realistic human, character, text, watermark, logo, UI frame, cluttered background, low contrast, blurry, duplicate, cropped effect, frame border";

type EffectInput = {
  category: EffectCategoryKey;
  description: string;
  id: string;
  name: string;
  prompt: string;
  tags: ReadonlyArray<string>;
};

function effect(input: EffectInput): EffectPreset {
  return { ...input, local: true };
}

export const EFFECT_PRESETS: ReadonlyArray<EffectPreset> = [
  effect({
    category: "elemental",
    description: "橙红火舌向外翻卷，中心高亮、边缘余烬飞散",
    id: "flame-burst",
    name: "火焰爆发",
    prompt:
      "stylized flame burst erupting from a single point, orange and red fire tongues, glowing core, embers and heat distortion, layered 2D fire shapes",
    tags: ["火焰", "爆炸", "元素", "fire"],
  }),
  effect({
    category: "elemental",
    description: "冷蓝冰晶从中心炸开，尖锐碎片与霜雾并存",
    id: "frost-shards",
    name: "冰霜碎裂",
    prompt:
      "ice shatter burst, sharp cyan crystal shards flying outward, frost mist, cold blue rim light, faceted 2D ice shapes",
    tags: ["冰", "碎裂", "元素", "ice"],
  }),
  effect({
    category: "elemental",
    description: "紫白闪电自上劈落，分叉弧线与电光核心",
    id: "lightning-strike",
    name: "雷电劈落",
    prompt:
      "vertical lightning strike, branching electric arcs, purple white plasma core, electric sparks, sharp zigzag silhouettes",
    tags: ["雷电", "能量", "元素", "lightning"],
  }),
  effect({
    category: "elemental",
    description: "水花向上冲起，透明水柱与飞溅水滴",
    id: "water-surge",
    name: "水流涌动",
    prompt:
      "water surge erupting upward, translucent blue water column, droplets and foam, flowing 2D shapes, specular highlights",
    tags: ["水", "流体", "元素", "water"],
  }),
  effect({
    category: "elemental",
    description: "青绿色风刃斜切，细长弧线与空气波纹",
    id: "wind-blade",
    name: "风刃",
    prompt:
      "crescent wind blade, teal air current, thin sharp arc, swirling leaves and dust, transparent motion trails",
    tags: ["风", "斩击", "元素", "wind"],
  }),
  effect({
    category: "elemental",
    description: "褐色岩石崩裂，碎块与尘土向外抛射",
    id: "stone-break",
    name: "岩石崩裂",
    prompt:
      "rock shatter impact, brown stone chunks flying outward, dust cloud, cracked ground, chunky 2D debris shapes",
    tags: ["土", "碎裂", "元素", "earth"],
  }),

  effect({
    category: "energy",
    description: "高能球体悬浮，内部纹理旋转、边缘发光",
    id: "energy-orb",
    name: "能量球",
    prompt:
      "charged energy orb, swirling inner texture, bright rim light, floating plasma sphere, radial glow, game VFX icon",
    tags: ["能量", "球体", "energy"],
  }),
  effect({
    category: "energy",
    description: "环形冲击波向外扩散，带空气扭曲与尘环",
    id: "shockwave",
    name: "冲击波",
    prompt:
      "expanding circular shockwave, translucent pressure ring, air distortion, dust ring, radial speed lines",
    tags: ["冲击波", "范围", "energy"],
  }),
  effect({
    category: "energy",
    description: "细长激光束贯穿画面，核心白热、外层红蓝",
    id: "laser-beam",
    name: "激光束",
    prompt:
      "thin laser beam crossing the frame, white hot core, red and blue outer glow, lens flare, horizontal energy trail",
    tags: ["激光", "光束", "energy"],
  }),
  effect({
    category: "energy",
    description: "等离子电弧缠绕，紫蓝分叉与高频抖动",
    id: "plasma-arc",
    name: "等离子电弧",
    prompt:
      "plasma arc coil, violet blue electric branches, high frequency jitter, glowing nodes, sci-fi energy effect",
    tags: ["等离子", "电弧", "energy"],
  }),
  effect({
    category: "energy",
    description: "半透明护盾泡包裹，六边形网格与边缘高光",
    id: "shield-bubble",
    name: "能量护盾",
    prompt:
      "translucent spherical energy shield, hexagonal grid pattern, bright rim, impact ripples, sci-fi barrier",
    tags: ["护盾", "防御", "energy"],
  }),
  effect({
    category: "energy",
    description: "竖向力场墙，流动条纹与扫描线",
    id: "force-field",
    name: "力场墙",
    prompt:
      "vertical force field wall, flowing energy stripes, scan lines, blue green glow, transparent sci-fi barrier",
    tags: ["力场", "屏障", "energy"],
  }),

  effect({
    category: "combat",
    description: "半月形刀光斜切，边缘锐利、拖尾渐隐",
    id: "sword-slash",
    name: "刀光斩击",
    prompt:
      "crescent sword slash arc, sharp white edge, fading motion trail, speed lines, dynamic diagonal composition",
    tags: ["斩击", "刀光", "combat"],
  }),
  effect({
    category: "combat",
    description: "武器被能量包裹，刃口发光、粒子上升",
    id: "sword-aura",
    name: "武器附魔",
    prompt:
      "glowing weapon aura, bright blade edge, rising particles, orange violet energy wrap, game skill effect",
    tags: ["附魔", "武器", "combat"],
  }),
  effect({
    category: "combat",
    description: "拳击命中点爆开，星形火花与冲击环",
    id: "impact-spark",
    name: "命中火花",
    prompt:
      "melee impact spark, star shaped flash, small shockwave ring, flying debris, high contrast hit effect",
    tags: ["命中", "火花", "combat"],
  }),
  effect({
    category: "combat",
    description: "枪口火焰短促喷出，烟尘与火星向右扩散",
    id: "muzzle-flash",
    name: "枪口火焰",
    prompt:
      "muzzle flash, short orange flame cone, smoke puff, hot sparks, directional side view, game gun VFX",
    tags: ["枪口", "射击", "combat"],
  }),
  effect({
    category: "combat",
    description: "球形爆炸，火球、烟环与碎片同时向外",
    id: "explosion-burst",
    name: "爆炸",
    prompt:
      "stylized explosion, orange fireball, dark smoke ring, flying debris, bright flash core, layered 2D explosion",
    tags: ["爆炸", "火球", "combat"],
  }),
  effect({
    category: "combat",
    description: "地面裂开，岩块翘起并伴随尘土与裂缝光",
    id: "ground-crack",
    name: "地面裂开",
    prompt:
      "ground crack impact, broken stone slabs lifting, dust plume, glowing fissure, heavy hit effect",
    tags: ["地面", "裂缝", "combat"],
  }),

  effect({
    category: "weather",
    description: "密集雨幕斜落，水花与地面反光",
    id: "rain-sheet",
    name: "雨幕",
    prompt:
      "heavy rain sheet, diagonal rain streaks, splashes on ground, wet reflections, layered 2D weather overlay",
    tags: ["雨", "天气", "weather"],
  }),
  effect({
    category: "weather",
    description: "风雪卷动，雪片与阵风形成斜向层次",
    id: "snowstorm",
    name: "风雪",
    prompt:
      "snowstorm overlay, wind driven snow flakes, swirling white layers, cold blue tint, soft depth",
    tags: ["雪", "风暴", "weather"],
  }),
  effect({
    category: "weather",
    description: "低空雾层缓慢流动，远处被柔化",
    id: "fog-bank",
    name: "雾气",
    prompt:
      "low fog bank, soft volumetric layers, drifting mist, muted background, horizontal 2D atmosphere",
    tags: ["雾", "氛围", "weather"],
  }),
  effect({
    category: "weather",
    description: "沙尘横扫，颗粒与旋涡形成黄褐色层次",
    id: "sandstorm",
    name: "沙尘暴",
    prompt:
      "sandstorm sweep, yellow brown dust particles, swirling gusts, low visibility, layered desert weather",
    tags: ["沙尘", "风暴", "weather"],
  }),
  effect({
    category: "weather",
    description: "枫叶被风卷起，叶片翻转、疏密有致",
    id: "maple-leaves",
    name: "落叶",
    prompt:
      "maple leaves caught by wind, red orange leaf swirl, varied rotation, soft depth layers, autumn overlay",
    tags: ["落叶", "秋", "weather"],
  }),
  effect({
    category: "weather",
    description: "萤火在暗处漂浮，光点疏密与呼吸感",
    id: "fireflies",
    name: "萤火",
    prompt:
      "floating fireflies, warm yellow green glowing dots, soft bokeh, drifting in dark air, magical night overlay",
    tags: ["萤火", "光点", "weather"],
  }),

  effect({
    category: "particles",
    description: "粒子沿方向汇聚成流，带速度拖尾",
    id: "particle-stream",
    name: "粒子流",
    prompt:
      "particle stream flowing along a curve, bright heads with fading trails, dense to sparse distribution",
    tags: ["粒子", "流", "particles"],
  }),
  effect({
    category: "particles",
    description: "星尘缓慢漂浮，大小光点形成空间层次",
    id: "stardust",
    name: "星尘",
    prompt:
      "stardust field, sparkling dots of varied size, soft glow, slow floating depth layers, dark background",
    tags: ["星尘", "粒子", "particles"],
  }),
  effect({
    category: "particles",
    description: "火星沿曲线飞散，中心亮、尾部细",
    id: "spark-trail",
    name: "火花拖尾",
    prompt:
      "spark trail, bright orange embers flying along a curve, thin fading tails, hot core, game VFX",
    tags: ["火花", "拖尾", "particles"],
  }),
  effect({
    category: "particles",
    description: "细长能量线交错，节点发光",
    id: "energy-lines",
    name: "能量线",
    prompt:
      "thin energy lines crossing, glowing nodes at intersections, cyan violet gradients, technical VFX overlay",
    tags: ["能量线", "网络", "particles"],
  }),
  effect({
    category: "particles",
    description: "旋涡状粒子向内收束，中心有吸力感",
    id: "vortex",
    name: "粒子旋涡",
    prompt:
      "particle vortex, spiraling inward, glowing spiral arms, dark center, suction motion, 2D energy swirl",
    tags: ["旋涡", "吸力", "particles"],
  }),
  effect({
    category: "particles",
    description: "物体碎裂成小块，碎片沿冲击方向散开",
    id: "shatter",
    name: "碎裂",
    prompt:
      "object shatter, sharp fragments flying outward, bright fracture lines, dust and small debris, impact direction",
    tags: ["碎裂", "碎片", "particles"],
  }),

  effect({
    category: "transition",
    description: "全屏闪白，中心过曝、边缘快速衰减",
    id: "white-flash",
    name: "闪白",
    prompt:
      "full screen white flash, overexposed center, fast falloff, soft bloom edges, transition frame",
    tags: ["闪白", "转场", "transition"],
  }),
  effect({
    category: "transition",
    description: "画面压暗到黑，保留轻微暗角与颗粒",
    id: "black-fade",
    name: "淡入黑场",
    prompt:
      "fade to black transition, soft vignette, subtle film grain, even darkness, cinematic frame",
    tags: ["黑场", "转场", "transition"],
  }),
  effect({
    category: "transition",
    description: "圆形光圈从中心收拢或展开",
    id: "iris-close",
    name: "圆形光圈",
    prompt:
      "iris transition, circular mask closing or opening, clean edge, soft highlight rim, classic animation transition",
    tags: ["光圈", "转场", "transition"],
  }),
  effect({
    category: "transition",
    description: "斜向划像扫过，边缘带速度与拖影",
    id: "wipe-swipe",
    name: "斜向划像",
    prompt:
      "diagonal wipe transition, sharp moving edge, motion streak, two tone frame, dynamic swipe",
    tags: ["划像", "转场", "transition"],
  }),
  effect({
    category: "transition",
    description: "胶片灼烧从边缘蔓延，橙红焦痕与孔洞",
    id: "film-burn",
    name: "胶片灼烧",
    prompt:
      "film burn transition, orange ember edge, burning holes, charred paper texture, vintage film frame",
    tags: ["胶片", "灼烧", "transition"],
  }),
  effect({
    category: "transition",
    description: "像素块错位抖动，RGB 分离后切换画面",
    id: "glitch-transition",
    name: "故障转场",
    prompt:
      "digital glitch transition, pixel block displacement, RGB channel split, scanline tear, cyberpunk frame",
    tags: ["故障", "像素", "transition"],
  }),

  effect({
    category: "stylized",
    description: "卡通爆炸：粗轮廓、明亮色块、夸张星形",
    id: "cartoon-explosion",
    name: "卡通爆炸",
    prompt:
      "cartoon explosion, bold black outline, flat bright color blocks, exaggerated star shape, comic impact",
    tags: ["卡通", "爆炸", "stylized"],
  }),
  effect({
    category: "stylized",
    description: "漫画速度线从焦点放射，黑白高对比",
    id: "comic-speed-lines",
    name: "漫画速度线",
    prompt:
      "manga speed lines, radial black and white strokes, high contrast, focus point, comic action frame",
    tags: ["漫画", "速度线", "stylized"],
  }),
  effect({
    category: "stylized",
    description: "水墨晕染扩散，墨滴与飞白边缘",
    id: "ink-wash",
    name: "水墨扩散",
    prompt:
      "ink wash diffusion, black ink bleed, dry brush edges, splashes, traditional Chinese painting texture",
    tags: ["水墨", "东方", "stylized"],
  }),
  effect({
    category: "stylized",
    description: "霓虹灯管发光，强色差与暗部反射",
    id: "neon-glow",
    name: "霓虹辉光",
    prompt:
      "neon glow effect, bright magenta and cyan tubes, strong bloom, wet reflections, night city VFX",
    tags: ["霓虹", "辉光", "stylized"],
  }),
  effect({
    category: "stylized",
    description: "像素爆炸：阶梯状边缘、有限色板",
    id: "pixel-burst",
    name: "像素爆炸",
    prompt:
      "pixel art explosion, stepped edges, limited color palette, chunky particles, retro game VFX",
    tags: ["像素", "复古", "stylized"],
  }),
  effect({
    category: "stylized",
    description: "赛璐璐分层阴影，清晰色块与描边",
    id: "cel-shaded",
    name: "赛璐璐特效",
    prompt:
      "cel shaded effect, flat color layers, crisp outlines, two tone shadow, anime VFX frame",
    tags: ["赛璐璐", "动画", "stylized"],
  }),

  effect({
    category: "postfx",
    description: "高光泛光溢出，亮部向周围扩散",
    id: "bloom",
    name: "泛光",
    prompt:
      "bloom post processing, bright highlights spilling into surrounding area, soft glow, cinematic lens",
    tags: ["泛光", "后处理", "postfx"],
  }),
  effect({
    category: "postfx",
    description: "RGB 通道错位，边缘出现红蓝分离",
    id: "chromatic-aberration",
    name: "色差",
    prompt:
      "chromatic aberration, red blue channel split at edges, subtle distortion, lens artifact",
    tags: ["色差", "镜头", "postfx"],
  }),
  effect({
    category: "postfx",
    description: "细密胶片颗粒覆盖，暗部更明显",
    id: "film-grain",
    name: "胶片颗粒",
    prompt: "film grain overlay, fine monochrome noise, stronger in shadows, vintage texture",
    tags: ["颗粒", "胶片", "postfx"],
  }),
  effect({
    category: "postfx",
    description: "四角压暗，视线集中到中心",
    id: "vignette",
    name: "暗角",
    prompt: "vignette post effect, darkened corners, soft radial falloff, focus center",
    tags: ["暗角", "构图", "postfx"],
  }),
  effect({
    category: "postfx",
    description: "运动方向拖影，边缘拉长而中心清晰",
    id: "motion-blur",
    name: "运动模糊",
    prompt:
      "directional motion blur, streaked edges, clear center, speed sensation, cinematic post effect",
    tags: ["模糊", "速度", "postfx"],
  }),
  effect({
    category: "postfx",
    description: "热浪扭曲空气，背景出现波纹",
    id: "heat-haze",
    name: "热浪扭曲",
    prompt:
      "heat haze distortion, wavy air refraction, shimmering background, warm color shift, desert heat",
    tags: ["热浪", "扭曲", "postfx"],
  }),

  effect({
    category: "magic",
    description: "多层魔法阵旋转，符文与光柱升起",
    id: "magic-circle",
    name: "魔法阵",
    prompt:
      "layered magic circle, glowing runes, rotating rings, light pillar, arcane symbols, fantasy VFX",
    tags: ["魔法阵", "符文", "magic"],
  }),
  effect({
    category: "magic",
    description: "召唤门洞打开，边缘能量与内部星云",
    id: "summon-portal",
    name: "召唤门",
    prompt:
      "summoning portal, oval energy gate, swirling nebula inside, glowing rim, arcane particles",
    tags: ["召唤", "传送门", "magic"],
  }),
  effect({
    category: "magic",
    description: "治疗光环向上飘升，柔绿色光点",
    id: "heal-aura",
    name: "治疗光环",
    prompt:
      "healing aura, soft green rising light, floating plus symbols, gentle glow, support magic VFX",
    tags: ["治疗", "光环", "magic"],
  }),
  effect({
    category: "magic",
    description: "诅咒黑雾缠绕，紫黑粒子与裂纹",
    id: "curse-smoke",
    name: "诅咒黑雾",
    prompt:
      "curse smoke, dark violet mist, creeping cracks, ominous particles, debuff magic effect",
    tags: ["诅咒", "黑雾", "magic"],
  }),
  effect({
    category: "magic",
    description: "时空裂隙竖向撕开，边缘碎片与星光",
    id: "time-rift",
    name: "时空裂隙",
    prompt:
      "time rift, vertical tear in space, glowing edges, floating fragments, starry void inside",
    tags: ["时空", "裂隙", "magic"],
  }),
  effect({
    category: "magic",
    description: "圣光从上方落下，金色光束与羽状光点",
    id: "holy-light",
    name: "圣光",
    prompt:
      "holy light descending, golden god rays, feather like particles, radiant halo, divine VFX",
    tags: ["圣光", "神圣", "magic"],
  }),

  effect({
    category: "game",
    description: "升级光环从脚下升起，金色粒子上冲",
    id: "level-up",
    name: "升级",
    prompt:
      "level up effect, golden ring rising from ground, upward particles, bright flash, game UI VFX",
    tags: ["升级", "反馈", "game"],
  }),
  effect({
    category: "game",
    description: "拾取闪光，物品周围短促星芒",
    id: "item-pickup",
    name: "拾取",
    prompt:
      "item pickup sparkle, short star burst around object, warm glow, small particles, game feedback",
    tags: ["拾取", "闪光", "game"],
  }),
  effect({
    category: "game",
    description: "冷却扇形扫过，边缘高亮并逐渐消退",
    id: "cooldown-sweep",
    name: "技能冷却",
    prompt:
      "cooldown sweep, radial sector wipe, bright edge, dark cooldown overlay, game HUD effect",
    tags: ["冷却", "HUD", "game"],
  }),
  effect({
    category: "game",
    description: "命中标记：短促十字星与数字弹出位",
    id: "hit-marker",
    name: "命中标记",
    prompt: "hit marker, four short diagonal strokes, bright center flash, compact game feedback",
    tags: ["命中", "标记", "game"],
  }),
  effect({
    category: "game",
    description: "暴击爆发，红金色星芒与强烈冲击",
    id: "critical-hit",
    name: "暴击",
    prompt:
      "critical hit burst, red gold star flash, sharp radiating spikes, strong impact, game damage feedback",
    tags: ["暴击", "伤害", "game"],
  }),
  effect({
    category: "game",
    description: "增益光环环绕，向上箭头与柔和光点",
    id: "buff-aura",
    name: "增益光环",
    prompt:
      "buff aura, rotating soft light ring, upward arrows, green gold particles, support feedback",
    tags: ["增益", "光环", "game"],
  }),

  effect({
    category: "cg",
    description: "厚重烟雾翻涌，体积感与内部火光",
    id: "smoke-simulation",
    name: "烟雾模拟",
    prompt:
      "volumetric smoke simulation, rolling billows, internal fire glow, layered depth, cinematic CG element",
    tags: ["烟雾", "体积", "cg"],
  }),
  effect({
    category: "cg",
    description: "火焰流体上升，火舌与火星分层",
    id: "fire-simulation",
    name: "火焰模拟",
    prompt:
      "fire simulation, rising flame fluid, orange yellow core, dark smoke tips, embers, cinematic CG element",
    tags: ["火焰", "流体", "cg"],
  }),
  effect({
    category: "cg",
    description: "流体飞溅，水花与液滴形成弧线",
    id: "fluid-splash",
    name: "流体飞溅",
    prompt:
      "fluid splash simulation, curved water sheet, flying droplets, specular highlights, cinematic CG element",
    tags: ["流体", "水花", "cg"],
  }),
  effect({
    category: "cg",
    description: "建筑或物体破碎，碎块与粉尘分层抛射",
    id: "debris-destruction",
    name: "破坏碎片",
    prompt:
      "destruction simulation, shattered chunks, dust layers, debris trajectories, impact shockwave, cinematic CG",
    tags: ["破坏", "碎片", "cg"],
  }),
  effect({
    category: "cg",
    description: "能量拖尾划过画面，核心亮、尾部散",
    id: "energy-trail",
    name: "能量拖尾",
    prompt:
      "energy trail, bright core streaking across frame, dissolving tail, sparks, cinematic motion element",
    tags: ["拖尾", "能量", "cg"],
  }),
  effect({
    category: "cg",
    description: "环境天气合成：雨、雾、光斑与远景分层",
    id: "environment-weather",
    name: "环境天气合成",
    prompt:
      "environment weather composite, rain and fog layers, light shafts, atmospheric depth, cinematic background element",
    tags: ["环境", "天气", "cg"],
  }),
];

export function buildEffectPrompt(preset: EffectPreset): string {
  return [EFFECT_PREFIX, preset.prompt, EFFECT_SUFFIX].join(", ");
}

export function buildEffectNegative(): string {
  return EFFECT_NEGATIVE_PROMPT;
}
