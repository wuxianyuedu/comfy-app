import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_MAGIC = [
  defineEffect({
    category: "magic",
    description: "多层魔法阵旋转，符文与光柱升起",
    id: "magic-circle",
    name: "魔法阵",
    prompt:
      "layered magic circle, glowing runes, rotating rings, light pillar, arcane symbols, fantasy VFX",
    tags: ["魔法阵", "符文", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "召唤门洞打开，边缘能量与内部星云",
    id: "summon-portal",
    name: "召唤门",
    prompt:
      "summoning portal, oval energy gate, swirling nebula inside, glowing rim, arcane particles",
    tags: ["召唤", "传送门", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "治疗光环向上飘升，柔绿色光点",
    id: "heal-aura",
    name: "治疗光环",
    prompt:
      "healing aura, soft green rising light, floating plus symbols, gentle glow, support magic VFX",
    tags: ["治疗", "光环", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "诅咒黑雾缠绕，紫黑粒子与裂纹",
    id: "curse-smoke",
    name: "诅咒黑雾",
    prompt:
      "curse smoke, dark violet mist, creeping cracks, ominous particles, debuff magic effect",
    tags: ["诅咒", "黑雾", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "时空裂隙竖向撕开，边缘碎片与星光",
    id: "time-rift",
    name: "时空裂隙",
    prompt:
      "time rift, vertical tear in space, glowing edges, floating fragments, starry void inside",
    tags: ["时空", "裂隙", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "圣光从上方落下，金色光束与羽状光点",
    id: "holy-light",
    name: "圣光",
    prompt:
      "holy light descending, golden god rays, feather like particles, radiant halo, divine VFX",
    tags: ["圣光", "神圣", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "冰晶法术凝结，霜环与雪粒向外扩散",
    id: "frost-cast",
    name: "冰霜法术",
    metadata: { lifecycle: "impact", motion: "expand", particles: "debris" },
    prompt:
      "frost spell cast, ice crystals forming at the center, frozen ring expanding, snow particles, cold blue magic",
    tags: ["冰霜", "法术", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "火焰符文盘旋后喷发，带燃烧灰烬",
    id: "rune-inferno",
    name: "符文烈焰",
    metadata: { lifecycle: "anticipation", motion: "spin", particles: "sparks" },
    prompt:
      "burning rune circle, fire symbols spiraling before eruption, rising embers, inferno magic release",
    tags: ["符文", "烈焰", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "自然能量发芽，藤蔓与绿叶向上生长",
    id: "nature-bloom",
    name: "自然绽放",
    metadata: { lifecycle: "active", motion: "rise", particles: "light" },
    prompt:
      "nature magic bloom, vines and leaves growing upward, green energy motes, organic curves, life spell effect",
    tags: ["自然", "生长", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "灵魂光点汇聚成模糊人形后消散",
    id: "soul-gather",
    name: "灵魂汇聚",
    metadata: { lifecycle: "dissipate", motion: "rise", particles: "light" },
    prompt:
      "souls gathering into a faint human shaped light, translucent wisps, blue white glow, ghostly dissolution",
    tags: ["灵魂", "光点", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "闪电在法杖周围缠绕，逐步聚集",
    id: "storm-charge",
    name: "风暴蓄能",
    metadata: { lifecycle: "anticipation", motion: "spin", particles: "light" },
    prompt:
      "storm magic charging, lightning arcs circling a focal point, rotating clouds, increasing electric brightness",
    tags: ["风暴", "蓄能", "magic"],
  }),
  defineEffect({
    category: "magic",
    description: "暗影触手从地面伸出，环绕并抓取",
    id: "shadow-tendrils",
    name: "暗影触手",
    metadata: { lifecycle: "active", motion: "flow", particles: "smoke" },
    prompt:
      "dark shadow tendrils rising from the ground, curling around a focal point, smoky black edges, purple highlights",
    tags: ["暗影", "触手", "magic"],
  }),
];
