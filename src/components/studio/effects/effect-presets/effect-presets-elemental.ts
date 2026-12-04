import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_ELEMENTAL = [
  defineEffect({
    category: "elemental",
    description: "橙红火舌向外翻卷，中心高亮、边缘余烬飞散",
    id: "flame-burst",
    name: "火焰爆发",
    prompt:
      "stylized flame burst erupting from a single point, orange and red fire tongues, glowing core, embers and heat distortion, layered 2D fire shapes",
    tags: ["火焰", "爆炸", "元素", "fire"],
  }),
  defineEffect({
    category: "elemental",
    description: "冷蓝冰晶从中心炸开，尖锐碎片与霜雾并存",
    id: "frost-shards",
    name: "冰霜碎裂",
    prompt:
      "ice shatter burst, sharp cyan crystal shards flying outward, frost mist, cold blue rim light, faceted 2D ice shapes",
    tags: ["冰", "碎裂", "元素", "ice"],
  }),
  defineEffect({
    category: "elemental",
    description: "紫白闪电自上劈落，分叉弧线与电光核心",
    id: "lightning-strike",
    name: "雷电劈落",
    prompt:
      "vertical lightning strike, branching electric arcs, purple white plasma core, electric sparks, sharp zigzag silhouettes",
    tags: ["雷电", "能量", "元素", "lightning"],
  }),
  defineEffect({
    category: "elemental",
    description: "水花向上冲起，透明水柱与飞溅水滴",
    id: "water-surge",
    name: "水流涌动",
    prompt:
      "water surge erupting upward, translucent blue water column, droplets and foam, flowing 2D shapes, specular highlights",
    tags: ["水", "流体", "元素", "water"],
  }),
  defineEffect({
    category: "elemental",
    description: "青绿色风刃斜切，细长弧线与空气波纹",
    id: "wind-blade",
    name: "风刃",
    prompt:
      "crescent wind blade, teal air current, thin sharp arc, swirling leaves and dust, transparent motion trails",
    tags: ["风", "斩击", "元素", "wind"],
  }),
  defineEffect({
    category: "elemental",
    description: "褐色岩石崩裂，碎块与尘土向外抛射",
    id: "stone-break",
    name: "岩石崩裂",
    prompt:
      "rock shatter impact, brown stone chunks flying outward, dust cloud, cracked ground, chunky 2D debris shapes",
    tags: ["土", "碎裂", "元素", "earth"],
  }),
  defineEffect({
    category: "elemental",
    description: "岩浆沿地面流动，亮红裂纹与黑色冷却外壳",
    id: "magma-flow",
    name: "岩浆流动",
    metadata: { lifecycle: "loop", loop: true, motion: "flow", particles: "liquid" },
    prompt:
      "magma flow along cracked ground, molten orange rivers, black cooling crust, glowing fissures, viscous liquid motion",
    tags: ["岩浆", "流动", "元素", "magma"],
  }),
  defineEffect({
    category: "elemental",
    description: "有毒绿雾翻涌，气泡与腐蚀颗粒缓慢上升",
    id: "toxic-cloud",
    name: "毒雾",
    metadata: { lifecycle: "dissipate", motion: "rise", particles: "smoke" },
    prompt:
      "toxic green cloud, bubbling liquid droplets, corrosive particles rising slowly, noxious vapor, soft translucent layers",
    tags: ["毒", "烟雾", "元素", "poison"],
  }),
  defineEffect({
    category: "elemental",
    description: "圣白光柱落下，边缘有细小光点与羽毛状辉光",
    id: "light-beam",
    name: "圣光柱",
    metadata: { lifecycle: "active", motion: "fall", particles: "light" },
    prompt:
      "holy light beam descending from above, warm white core, golden rim, feather like particles, radiant vertical shaft",
    tags: ["圣光", "光柱", "元素", "holy"],
  }),
  defineEffect({
    category: "elemental",
    description: "黑色空间裂隙撕开，紫电与碎星从内部溢出",
    id: "shadow-rift",
    name: "暗影裂隙",
    metadata: { lifecycle: "active", motion: "expand", particles: "light" },
    prompt:
      "dark shadow rift tearing open, violet edges, floating void fragments, black center, ominous energy leaking out",
    tags: ["暗影", "裂隙", "元素", "shadow"],
  }),
  defineEffect({
    category: "elemental",
    description: "沙粒被冲击卷起，形成旋转的褐色沙墙",
    id: "sand-burst",
    name: "沙暴爆发",
    metadata: { lifecycle: "impact", motion: "expand", particles: "debris" },
    prompt:
      "sand burst impact, brown grains blasted outward, rotating dust wall, gritty particles, desert shockwave",
    tags: ["沙", "爆发", "元素", "sand"],
  }),
  defineEffect({
    category: "elemental",
    description: "燃烧流星从天而降，长尾焰与空气撕裂",
    id: "meteor-fall",
    name: "陨星坠落",
    metadata: { lifecycle: "impact", motion: "fall", particles: "sparks" },
    prompt:
      "burning meteor falling diagonally, long flame tail, air distortion, glowing rock core, cinematic impact trajectory",
    tags: ["陨星", "火焰", "元素", "meteor"],
  }),
];
