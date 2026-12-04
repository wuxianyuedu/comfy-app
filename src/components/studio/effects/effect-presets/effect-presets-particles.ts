import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_PARTICLES = [
  defineEffect({
    category: "particles",
    description: "粒子沿方向汇聚成流，带速度拖尾",
    id: "particle-stream",
    name: "粒子流",
    prompt:
      "particle stream flowing along a curve, bright heads with fading trails, dense to sparse distribution",
    tags: ["粒子", "流", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "星尘缓慢漂浮，大小光点形成空间层次",
    id: "stardust",
    name: "星尘",
    prompt:
      "stardust field, sparkling dots of varied size, soft glow, slow floating depth layers, dark background",
    tags: ["星尘", "粒子", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "火星沿曲线飞散，中心亮、尾部细",
    id: "spark-trail",
    name: "火花拖尾",
    prompt:
      "spark trail, bright orange embers flying along a curve, thin fading tails, hot core, game VFX",
    tags: ["火花", "拖尾", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "细长能量线交错，节点发光",
    id: "energy-lines",
    name: "能量线",
    prompt:
      "thin energy lines crossing, glowing nodes at intersections, cyan violet gradients, technical VFX overlay",
    tags: ["能量线", "网络", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "旋涡状粒子向内收束，中心有吸力感",
    id: "vortex",
    name: "粒子旋涡",
    prompt:
      "particle vortex, spiraling inward, glowing spiral arms, dark center, suction motion, 2D energy swirl",
    tags: ["旋涡", "吸力", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "物体碎裂成小块，碎片沿冲击方向散开",
    id: "shatter",
    name: "碎裂",
    prompt:
      "object shatter, sharp fragments flying outward, bright fracture lines, dust and small debris, impact direction",
    tags: ["碎裂", "碎片", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "彩纸从上方洒落，旋转、飘动、层层叠叠",
    id: "confetti",
    name: "彩纸雨",
    metadata: { lifecycle: "active", motion: "fall", particles: "debris" },
    prompt:
      "confetti rain, colorful paper pieces falling and rotating, layered depth, celebratory 2D particles",
    tags: ["彩纸", "庆祝", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "透明气泡缓慢上浮，边缘有高光与折射",
    id: "bubble-rise",
    name: "气泡上升",
    metadata: { lifecycle: "loop", loop: true, motion: "rise", particles: "liquid" },
    prompt:
      "transparent bubbles rising, rim highlights and refraction, varied sizes, soft aquatic motion, seamless loop",
    tags: ["气泡", "上升", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "阳光中的微尘漂浮，形成柔和空间层次",
    id: "dust-motes",
    name: "微尘",
    metadata: { lifecycle: "loop", loop: true, motion: "flow", particles: "light" },
    prompt:
      "floating dust motes in a light beam, tiny glowing specks, soft bokeh, quiet atmospheric motion",
    tags: ["微尘", "氛围", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "彩色丝带沿曲线流动，透明拖尾交织",
    id: "ribbon-flow",
    name: "丝带流",
    metadata: { lifecycle: "loop", loop: true, motion: "flow", particles: "none" },
    prompt:
      "flowing silk ribbons, translucent curved trails, cyan pink gradients, elegant looping motion",
    tags: ["丝带", "流动", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "像素方块聚散，形成数字化粒子云",
    id: "pixel-dust",
    name: "像素尘",
    metadata: { lifecycle: "loop", loop: true, motion: "flicker", particles: "light" },
    prompt:
      "pixel dust cloud, square particles clustering and scattering, limited color palette, retro digital motion",
    tags: ["像素", "粒子", "particles"],
  }),
  defineEffect({
    category: "particles",
    description: "发光雪片旋转飘落，边缘带星光",
    id: "snow-spark",
    name: "星光雪",
    metadata: { lifecycle: "loop", loop: true, motion: "spin", particles: "light" },
    prompt:
      "sparkling snow flakes, rotating star shaped crystals, soft glow, gentle falling motion, seamless winter loop",
    tags: ["雪", "星光", "particles"],
  }),
];
