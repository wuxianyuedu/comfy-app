import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_CG = [
  defineEffect({
    category: "cg",
    description: "厚重烟雾翻涌，体积感与内部火光",
    id: "smoke-simulation",
    name: "烟雾模拟",
    prompt:
      "volumetric smoke simulation, rolling billows, internal fire glow, layered depth, cinematic CG element",
    tags: ["烟雾", "体积", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "火焰流体上升，火舌与火星分层",
    id: "fire-simulation",
    name: "火焰模拟",
    prompt:
      "fire simulation, rising flame fluid, orange yellow core, dark smoke tips, embers, cinematic CG element",
    tags: ["火焰", "流体", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "流体飞溅，水花与液滴形成弧线",
    id: "fluid-splash",
    name: "流体飞溅",
    prompt:
      "fluid splash simulation, curved water sheet, flying droplets, specular highlights, cinematic CG element",
    tags: ["流体", "水花", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "建筑或物体破碎，碎块与粉尘分层抛射",
    id: "debris-destruction",
    name: "破坏碎片",
    prompt:
      "destruction simulation, shattered chunks, dust layers, debris trajectories, impact shockwave, cinematic CG",
    tags: ["破坏", "碎片", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "能量拖尾划过画面，核心亮、尾部散",
    id: "energy-trail",
    name: "能量拖尾",
    prompt:
      "energy trail, bright core streaking across frame, dissolving tail, sparks, cinematic motion element",
    tags: ["拖尾", "能量", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "环境天气合成：雨、雾、光斑与远景分层",
    id: "environment-weather",
    name: "环境天气合成",
    prompt:
      "environment weather composite, rain and fog layers, light shafts, atmospheric depth, cinematic background element",
    tags: ["环境", "天气", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "冲击波卷起地面尘土，形成环形灰墙",
    id: "dust-wave",
    name: "尘土冲击",
    metadata: { lifecycle: "impact", motion: "expand", particles: "smoke" },
    prompt:
      "dust shockwave rolling along the ground, brown annular cloud, debris lifted by pressure, cinematic impact",
    tags: ["尘土", "冲击波", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "熔融金属飞溅，亮橙液滴与冷却黑壳",
    id: "molten-splash",
    name: "熔融飞溅",
    metadata: { lifecycle: "impact", motion: "shatter", particles: "liquid" },
    prompt:
      "molten metal splash, bright orange liquid droplets, black cooling shells, sparks, heavy industrial impact",
    tags: ["熔融", "金属", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "玻璃碎裂，透明碎片折射彩虹高光",
    id: "glass-shatter",
    name: "玻璃碎裂",
    metadata: { lifecycle: "impact", motion: "shatter", particles: "debris" },
    prompt:
      "glass shatter, transparent shards flying outward, rainbow refractions, sharp fracture lines, cinematic debris",
    tags: ["玻璃", "碎裂", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "电磁脉冲扩散，蓝白电弧与设备干扰",
    id: "emp-burst",
    name: "电磁脉冲",
    metadata: { lifecycle: "impact", motion: "expand", particles: "light" },
    prompt:
      "electromagnetic pulse burst, blue white arcs expanding outward, interference rings, technological shockwave",
    tags: ["电磁", "脉冲", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "魔法尘埃围绕物体旋转，形成环绕轨迹",
    id: "orbital-dust",
    name: "环绕尘埃",
    metadata: { lifecycle: "loop", loop: true, motion: "spin", particles: "light" },
    prompt:
      "orbital dust ring, glowing particles circling an object, elliptical trajectories, magical continuous motion",
    tags: ["环绕", "尘埃", "cg"],
  }),
  defineEffect({
    category: "cg",
    description: "能量护盾受击，裂纹扩散后恢复",
    id: "shield-impact",
    name: "护盾受击",
    metadata: { lifecycle: "impact", motion: "pulse", particles: "light" },
    prompt:
      "energy shield impact, hexagonal crack pattern spreading across barrier, bright contact point, rippling recovery",
    tags: ["护盾", "受击", "cg"],
  }),
];
