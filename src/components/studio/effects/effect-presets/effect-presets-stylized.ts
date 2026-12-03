import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_STYLIZED = [
  defineEffect({
    category: "stylized",
    description: "卡通爆炸：粗轮廓、明亮色块、夸张星形",
    id: "cartoon-explosion",
    name: "卡通爆炸",
    prompt:
      "cartoon explosion, bold black outline, flat bright color blocks, exaggerated star shape, comic impact",
    tags: ["卡通", "爆炸", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "漫画速度线从焦点放射，黑白高对比",
    id: "comic-speed-lines",
    name: "漫画速度线",
    prompt:
      "manga speed lines, radial black and white strokes, high contrast, focus point, comic action frame",
    tags: ["漫画", "速度线", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "水墨晕染扩散，墨滴与飞白边缘",
    id: "ink-wash",
    name: "水墨扩散",
    prompt:
      "ink wash diffusion, black ink bleed, dry brush edges, splashes, traditional Chinese painting texture",
    tags: ["水墨", "东方", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "霓虹灯管发光，强色差与暗部反射",
    id: "neon-glow",
    name: "霓虹辉光",
    prompt:
      "neon glow effect, bright magenta and cyan tubes, strong bloom, wet reflections, night city VFX",
    tags: ["霓虹", "辉光", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "像素爆炸：阶梯状边缘、有限色板",
    id: "pixel-burst",
    name: "像素爆炸",
    prompt:
      "pixel art explosion, stepped edges, limited color palette, chunky particles, retro game VFX",
    tags: ["像素", "复古", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "赛璐璐分层阴影，清晰色块与描边",
    id: "cel-shaded",
    name: "赛璐璐特效",
    prompt:
      "cel shaded effect, flat color layers, crisp outlines, two tone shadow, anime VFX frame",
    tags: ["赛璐璐", "动画", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "剪纸层叠爆炸，纸边投影清晰",
    id: "paper-cut",
    name: "剪纸爆炸",
    metadata: { lifecycle: "impact", motion: "expand", particles: "debris" },
    prompt:
      "paper cut explosion, layered colored paper shapes, sharp cut edges, drop shadows, handcrafted 2D effect",
    tags: ["剪纸", "手工", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "粉笔粉尘爆开，粗糙颗粒与黑板纹理",
    id: "chalk-burst",
    name: "粉笔爆裂",
    metadata: { lifecycle: "impact", motion: "shatter", particles: "debris" },
    prompt:
      "chalk dust burst, rough granular particles, blackboard texture, hand drawn energy lines, tactile schoolyard effect",
    tags: ["粉笔", "颗粒", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "水彩颜料在水中扩散，柔和边缘与纸纹",
    id: "watercolor-bloom",
    name: "水彩晕染",
    metadata: { lifecycle: "active", motion: "flow", particles: "liquid" },
    prompt:
      "watercolor bloom, pigments diffusing in water, soft bleeding edges, paper texture, translucent color clouds",
    tags: ["水彩", "晕染", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "低多边形碎片爆开，几何切面清晰",
    id: "low-poly-burst",
    name: "低多边形爆发",
    metadata: { lifecycle: "impact", motion: "shatter", particles: "debris" },
    prompt:
      "low poly burst, triangular shards flying outward, flat shaded facets, geometric explosion, stylized game VFX",
    tags: ["低多边形", "几何", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "全息故障风格，扫描线与色块撕裂",
    id: "holographic-glitch",
    name: "全息故障",
    metadata: { lifecycle: "loop", loop: true, motion: "flicker", particles: "light" },
    prompt:
      "holographic glitch, horizontal scanline tears, cyan magenta blocks, translucent interference, looping digital artifact",
    tags: ["全息", "故障", "stylized"],
  }),
  defineEffect({
    category: "stylized",
    description: "CRT 显示器扫描闪烁，绿磷光与桶形扭曲",
    id: "retro-crt",
    name: "复古 CRT",
    metadata: { lifecycle: "loop", loop: true, motion: "flicker", particles: "light" },
    prompt:
      "retro CRT effect, green phosphor glow, scanlines, barrel distortion, screen flicker, vintage monitor artifact",
    tags: ["CRT", "复古", "stylized"],
  }),
];
