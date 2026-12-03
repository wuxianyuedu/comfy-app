import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_WEATHER = [
  defineEffect({
    category: "weather",
    description: "密集雨幕斜落，水花与地面反光",
    id: "rain-sheet",
    name: "雨幕",
    prompt:
      "heavy rain sheet, diagonal rain streaks, splashes on ground, wet reflections, layered 2D weather overlay",
    tags: ["雨", "天气", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "风雪卷动，雪片与阵风形成斜向层次",
    id: "snowstorm",
    name: "风雪",
    prompt:
      "snowstorm overlay, wind driven snow flakes, swirling white layers, cold blue tint, soft depth",
    tags: ["雪", "风暴", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "低空雾层缓慢流动，远处被柔化",
    id: "fog-bank",
    name: "雾气",
    prompt:
      "low fog bank, soft volumetric layers, drifting mist, muted background, horizontal 2D atmosphere",
    tags: ["雾", "氛围", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "沙尘横扫，颗粒与旋涡形成黄褐色层次",
    id: "sandstorm",
    name: "沙尘暴",
    prompt:
      "sandstorm sweep, yellow brown dust particles, swirling gusts, low visibility, layered desert weather",
    tags: ["沙尘", "风暴", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "枫叶被风卷起，叶片翻转、疏密有致",
    id: "maple-leaves",
    name: "落叶",
    prompt:
      "maple leaves caught by wind, red orange leaf swirl, varied rotation, soft depth layers, autumn overlay",
    tags: ["落叶", "秋", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "萤火在暗处漂浮，光点疏密与呼吸感",
    id: "fireflies",
    name: "萤火",
    prompt:
      "floating fireflies, warm yellow green glowing dots, soft bokeh, drifting in dark air, magical night overlay",
    tags: ["萤火", "光点", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "暴雨中闪电照亮云层，雨丝被短暂点亮",
    id: "thunder-rain",
    name: "雷雨",
    metadata: { lifecycle: "loop", loop: true, motion: "flicker", particles: "liquid" },
    prompt:
      "thunderstorm rain, lightning flash illuminating clouds, bright rain streaks, dramatic cold light, seamless weather loop",
    tags: ["雷雨", "闪电", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "冰雹密集落下，白色颗粒带短促弹跳",
    id: "hail",
    name: "冰雹",
    metadata: { lifecycle: "loop", loop: true, motion: "fall", particles: "debris" },
    prompt:
      "hailstorm, white ice pellets falling with small bounces, cold blue shadows, crisp weather overlay",
    tags: ["冰雹", "冰", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "漏斗状旋风卷起碎片，底部宽阔",
    id: "tornado",
    name: "龙卷风",
    metadata: { lifecycle: "loop", loop: true, motion: "spin", particles: "debris" },
    prompt:
      "small tornado, funnel shaped wind vortex, debris spiraling upward, wide base, layered 2D weather effect",
    tags: ["龙卷", "旋风", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "巨浪卷起并向前扑落，白色泡沫分层",
    id: "tsunami",
    name: "海啸",
    metadata: { lifecycle: "active", motion: "rise", particles: "liquid" },
    prompt:
      "tsunami wave rising and curling forward, deep blue water, white foam layers, massive scale, cinematic 2D wave",
    tags: ["海啸", "巨浪", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "花粉与微小光点随春风缓慢漂浮",
    id: "pollen",
    name: "花粉",
    metadata: { lifecycle: "loop", loop: true, motion: "rise", particles: "light" },
    prompt:
      "floating pollen and tiny seeds, soft warm backlight, gentle upward drift, spring atmosphere, seamless loop",
    tags: ["花粉", "春风", "weather"],
  }),
  defineEffect({
    category: "weather",
    description: "极光带在夜空中缓慢流动，绿紫渐变",
    id: "aurora",
    name: "极光",
    metadata: { lifecycle: "loop", loop: true, motion: "flow", particles: "light" },
    prompt:
      "aurora borealis, flowing green and violet curtains, starry night sky, soft atmospheric glow, seamless loop",
    tags: ["极光", "夜空", "weather"],
  }),
];
