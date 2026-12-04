import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_COMBAT = [
  defineEffect({
    category: "combat",
    description: "半月形刀光斜切，边缘锐利、拖尾渐隐",
    id: "sword-slash",
    name: "刀光斩击",
    prompt:
      "crescent sword slash arc, sharp white edge, fading motion trail, speed lines, dynamic diagonal composition",
    tags: ["斩击", "刀光", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "武器被能量包裹，刃口发光、粒子上升",
    id: "sword-aura",
    name: "武器附魔",
    prompt:
      "glowing weapon aura, bright blade edge, rising particles, orange violet energy wrap, game skill effect",
    tags: ["附魔", "武器", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "拳击命中点爆开，星形火花与冲击环",
    id: "impact-spark",
    name: "命中火花",
    prompt:
      "melee impact spark, star shaped flash, small shockwave ring, flying debris, high contrast hit effect",
    tags: ["命中", "火花", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "枪口火焰短促喷出，烟尘与火星向右扩散",
    id: "muzzle-flash",
    name: "枪口火焰",
    prompt:
      "muzzle flash, short orange flame cone, smoke puff, hot sparks, directional side view, game gun VFX",
    tags: ["枪口", "射击", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "球形爆炸，火球、烟环与碎片同时向外",
    id: "explosion-burst",
    name: "爆炸",
    prompt:
      "stylized explosion, orange fireball, dark smoke ring, flying debris, bright flash core, layered 2D explosion",
    tags: ["爆炸", "火球", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "地面裂开，岩块翘起并伴随尘土与裂缝光",
    id: "ground-crack",
    name: "地面裂开",
    prompt:
      "ground crack impact, broken stone slabs lifting, dust plume, glowing fissure, heavy hit effect",
    tags: ["地面", "裂缝", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "弹道高速划过，亮色拖尾与空气撕裂",
    id: "bullet-trail",
    name: "弹道拖尾",
    metadata: { lifecycle: "active", motion: "flow", particles: "light" },
    prompt:
      "bullet trail streaking horizontally, bright tracer core, fading light tail, air distortion, fast projectile effect",
    tags: ["弹道", "拖尾", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "重斧劈下，冲击点出现放射状裂纹",
    id: "axe-slam",
    name: "重斧下劈",
    metadata: { lifecycle: "impact", motion: "fall", particles: "debris" },
    prompt:
      "heavy axe slam, downward strike arc, radial ground cracks, stone chips, heavy impact dust",
    tags: ["斧击", "重击", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "箭矢命中，木屑与火花从接触点飞散",
    id: "arrow-impact",
    name: "箭矢命中",
    metadata: { lifecycle: "impact", motion: "expand", particles: "debris" },
    prompt:
      "arrow impact, wood splinters and sparks bursting from the hit point, small radial burst, tactile hit feedback",
    tags: ["箭矢", "命中", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "护盾被击碎，六边形碎片与电弧四散",
    id: "shield-break",
    name: "护盾击碎",
    metadata: { lifecycle: "impact", motion: "shatter", particles: "debris" },
    prompt:
      "energy shield breaking, hexagonal fragments flying outward, electric arcs, bright fracture lines, defensive burst",
    tags: ["护盾", "击碎", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "暴击瞬间红金星光爆发，冲击最强",
    id: "critical-burst",
    name: "暴击冲击",
    metadata: { lifecycle: "impact", motion: "expand", particles: "sparks" },
    prompt:
      "critical hit burst, red gold star flash, sharp radiating spikes, strong screen shake feeling, damage feedback",
    tags: ["暴击", "冲击", "combat"],
  }),
  defineEffect({
    category: "combat",
    description: "连续突进留下半透明残影与速度线",
    id: "combo-afterimage",
    name: "连击残影",
    metadata: { lifecycle: "active", motion: "flow", particles: "light" },
    prompt:
      "combo dash afterimage, repeated translucent silhouettes of motion, speed lines, cyan violet trails, fast attack feedback",
    tags: ["连击", "残影", "combat"],
  }),
];
