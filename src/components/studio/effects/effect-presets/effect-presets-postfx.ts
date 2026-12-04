import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_POSTFX = [
  defineEffect({
    category: "postfx",
    description: "高光泛光溢出，亮部向周围扩散",
    id: "bloom",
    name: "泛光",
    prompt:
      "bloom post processing, bright highlights spilling into surrounding area, soft glow, cinematic lens",
    tags: ["泛光", "后处理", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "RGB 通道错位，边缘出现红蓝分离",
    id: "chromatic-aberration",
    name: "色差",
    prompt:
      "chromatic aberration, red blue channel split at edges, subtle distortion, lens artifact",
    tags: ["色差", "镜头", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "细密胶片颗粒覆盖，暗部更明显",
    id: "film-grain",
    name: "胶片颗粒",
    prompt: "film grain overlay, fine monochrome noise, stronger in shadows, vintage texture",
    tags: ["颗粒", "胶片", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "四角压暗，视线集中到中心",
    id: "vignette",
    name: "暗角",
    prompt: "vignette post effect, darkened corners, soft radial falloff, focus center",
    tags: ["暗角", "构图", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "运动方向拖影，边缘拉长而中心清晰",
    id: "motion-blur",
    name: "运动模糊",
    prompt:
      "directional motion blur, streaked edges, clear center, speed sensation, cinematic post effect",
    tags: ["模糊", "速度", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "热浪扭曲空气，背景出现波纹",
    id: "heat-haze",
    name: "热浪扭曲",
    prompt:
      "heat haze distortion, wavy air refraction, shimmering background, warm color shift, desert heat",
    tags: ["热浪", "扭曲", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "镜头光晕横穿画面，出现彩色光圈",
    id: "lens-flare",
    name: "镜头光晕",
    metadata: { lifecycle: "active", motion: "flow", particles: "light" },
    prompt:
      "lens flare across frame, colored aperture rings, bright light source, anamorphic streak, cinematic overlay",
    tags: ["镜头", "光晕", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "景深模糊，前景与背景柔化、焦点清晰",
    id: "depth-of-field",
    name: "景深",
    metadata: { lifecycle: "active", motion: "flow", particles: "none" },
    prompt:
      "depth of field effect, sharp focus plane, soft foreground and background bokeh, cinematic focus falloff",
    tags: ["景深", "虚化", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "电影感调色，暗部偏青、亮部偏暖",
    id: "color-grade",
    name: "电影调色",
    metadata: { lifecycle: "active", motion: "flow", particles: "none" },
    prompt:
      "cinematic color grade, teal shadows, warm highlights, rich contrast, filmic tone curve, polished frame",
    tags: ["调色", "电影", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "扫描线覆盖，带轻微行抖动与辉光",
    id: "scanlines",
    name: "扫描线",
    metadata: { lifecycle: "loop", loop: true, motion: "flicker", particles: "light" },
    prompt:
      "CRT scanline overlay, horizontal lines, slight row jitter, soft phosphor glow, retro screen texture",
    tags: ["扫描线", "CRT", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "数字信号撕裂，画面分块错位",
    id: "digital-glitch",
    name: "数字故障",
    metadata: { lifecycle: "loop", loop: true, motion: "flicker", particles: "light" },
    prompt:
      "digital signal glitch, displaced image blocks, RGB split, compression artifacts, looping interference",
    tags: ["故障", "数字", "postfx"],
  }),
  defineEffect({
    category: "postfx",
    description: "光束穿过雾气，形成可见光柱与丁达尔效应",
    id: "light-rays",
    name: "体积光",
    metadata: { lifecycle: "loop", loop: true, motion: "flow", particles: "light" },
    prompt:
      "volumetric light rays, visible beams through mist, soft scattering, atmospheric depth, seamless subtle motion",
    tags: ["体积光", "丁达尔", "postfx"],
  }),
];
