import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_ENERGY = [
  defineEffect({
    category: "energy",
    description: "高能球体悬浮，内部纹理旋转、边缘发光",
    id: "energy-orb",
    name: "能量球",
    prompt:
      "charged energy orb, swirling inner texture, bright rim light, floating plasma sphere, radial glow, game VFX icon",
    tags: ["能量", "球体", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "环形冲击波向外扩散，带空气扭曲与尘环",
    id: "shockwave",
    name: "冲击波",
    prompt:
      "expanding circular shockwave, translucent pressure ring, air distortion, dust ring, radial speed lines",
    tags: ["冲击波", "范围", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "细长激光束贯穿画面，核心白热、外层红蓝",
    id: "laser-beam",
    name: "激光束",
    prompt:
      "thin laser beam crossing the frame, white hot core, red and blue outer glow, lens flare, horizontal energy trail",
    tags: ["激光", "光束", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "等离子电弧缠绕，紫蓝分叉与高频抖动",
    id: "plasma-arc",
    name: "等离子电弧",
    prompt:
      "plasma arc coil, violet blue electric branches, high frequency jitter, glowing nodes, sci-fi energy effect",
    tags: ["等离子", "电弧", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "半透明护盾泡包裹，六边形网格与边缘高光",
    id: "shield-bubble",
    name: "能量护盾",
    prompt:
      "translucent spherical energy shield, hexagonal grid pattern, bright rim, impact ripples, sci-fi barrier",
    tags: ["护盾", "防御", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "竖向力场墙，流动条纹与扫描线",
    id: "force-field",
    name: "力场墙",
    prompt:
      "vertical force field wall, flowing energy stripes, scan lines, blue green glow, transparent sci-fi barrier",
    tags: ["力场", "屏障", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "能量从四周向中心收束，亮度逐步升高",
    id: "charge-up",
    name: "蓄能",
    metadata: { lifecycle: "anticipation", motion: "expand", particles: "light" },
    prompt:
      "energy charge up, particles converging toward a single point, increasing brightness, compression ring, ready to release",
    tags: ["蓄能", "起手", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "光能从武器尖端喷出，锥形光束与后坐力环",
    id: "beam-cast",
    name: "光束施放",
    metadata: { lifecycle: "active", motion: "expand", particles: "light" },
    prompt:
      "energy beam cast from a focal point, conical light burst, recoil ring, hot white core, directional sci-fi VFX",
    tags: ["光束", "施放", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "电弧在多个节点间跳跃，形成连锁轨迹",
    id: "chain-lightning",
    name: "连锁闪电",
    metadata: { lifecycle: "impact", motion: "flicker", particles: "light" },
    prompt:
      "chain lightning jumping between three points, branching electric paths, bright nodes, rapid flicker, game skill effect",
    tags: ["连锁", "闪电", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "空间被压成旋涡，光点沿螺旋轨道下坠",
    id: "gravity-well",
    name: "重力井",
    metadata: { lifecycle: "active", loop: true, motion: "spin", particles: "light" },
    prompt:
      "gravity well, spiral light trails falling inward, dark center, curved spacetime rings, continuous suction effect",
    tags: ["重力", "旋涡", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "核心瞬间过曝，星形冲击环向外炸开",
    id: "nova-burst",
    name: "新星爆发",
    metadata: { lifecycle: "impact", motion: "expand", particles: "light" },
    prompt:
      "nova burst, overexposed white core, star shaped shock ring, radial rays, brilliant energy explosion",
    tags: ["新星", "爆发", "energy"],
  }),
  defineEffect({
    category: "energy",
    description: "全息圆环层层展开，扫描线沿环面流动",
    id: "hologram-ring",
    name: "全息光环",
    metadata: { lifecycle: "loop", loop: true, motion: "spin", particles: "light" },
    prompt:
      "holographic ring, concentric cyan circles, rotating scanlines, translucent projection, futuristic interface effect",
    tags: ["全息", "光环", "energy"],
  }),
];
