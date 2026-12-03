import { defineEffect } from "../effect-preset-model";

export const EFFECT_PRESETS_TRANSITION = [
  defineEffect({
    category: "transition",
    description: "全屏闪白，中心过曝、边缘快速衰减",
    id: "white-flash",
    name: "闪白",
    prompt:
      "full screen white flash, overexposed center, fast falloff, soft bloom edges, transition frame",
    tags: ["闪白", "转场", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "画面压暗到黑，保留轻微暗角与颗粒",
    id: "black-fade",
    name: "淡入黑场",
    prompt:
      "fade to black transition, soft vignette, subtle film grain, even darkness, cinematic frame",
    tags: ["黑场", "转场", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "圆形光圈从中心收拢或展开",
    id: "iris-close",
    name: "圆形光圈",
    prompt:
      "iris transition, circular mask closing or opening, clean edge, soft highlight rim, classic animation transition",
    tags: ["光圈", "转场", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "斜向划像扫过，边缘带速度与拖影",
    id: "wipe-swipe",
    name: "斜向划像",
    prompt:
      "diagonal wipe transition, sharp moving edge, motion streak, two tone frame, dynamic swipe",
    tags: ["划像", "转场", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "胶片灼烧从边缘蔓延，橙红焦痕与孔洞",
    id: "film-burn",
    name: "胶片灼烧",
    prompt:
      "film burn transition, orange ember edge, burning holes, charred paper texture, vintage film frame",
    tags: ["胶片", "灼烧", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "像素块错位抖动，RGB 分离后切换画面",
    id: "glitch-transition",
    name: "故障转场",
    prompt:
      "digital glitch transition, pixel block displacement, RGB channel split, scanline tear, cyberpunk frame",
    tags: ["故障", "像素", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "径向模糊从中心拉出，速度感强烈",
    id: "radial-blur",
    name: "径向模糊",
    metadata: { lifecycle: "transition", motion: "expand", particles: "light" },
    prompt:
      "radial blur zoom transition, streaks pulling outward from center, fast motion, luminous edges",
    tags: ["径向", "模糊", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "快门叶片旋转收拢，形成机械切换",
    id: "shutter-wipe",
    name: "快门划像",
    metadata: { lifecycle: "transition", motion: "spin", particles: "none" },
    prompt:
      "camera shutter wipe, rotating blades closing over frame, mechanical circular mask, crisp transition",
    tags: ["快门", "划像", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "液体波纹扫过画面，边缘折射变形",
    id: "liquid-wipe",
    name: "液体划像",
    metadata: { lifecycle: "transition", motion: "flow", particles: "liquid" },
    prompt:
      "liquid wipe transition, water surface sweeping across frame, refraction edge, fluid distortion, seamless motion",
    tags: ["液体", "划像", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "暖色漏光从画面一侧涌入，带胶片颗粒",
    id: "light-leak",
    name: "漏光转场",
    metadata: { lifecycle: "transition", motion: "flow", particles: "light" },
    prompt:
      "film light leak transition, warm orange glow flooding from one side, lens flare, subtle grain",
    tags: ["漏光", "胶片", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "传送门打开后切换场景，边缘能量旋转",
    id: "portal-transition",
    name: "传送门转场",
    metadata: { lifecycle: "transition", motion: "spin", particles: "light" },
    prompt:
      "portal transition, circular energy gate opening, swirling rim, scene reveal through center, sci-fi wipe",
    tags: ["传送门", "转场", "transition"],
  }),
  defineEffect({
    category: "transition",
    description: "画面溶解成粒子后重新聚合",
    id: "dissolve",
    name: "溶解转场",
    metadata: { lifecycle: "transition", motion: "shatter", particles: "light" },
    prompt:
      "dissolve transition, image breaking into particles then reassembling, floating fragments, soft scatter",
    tags: ["溶解", "粒子", "transition"],
  }),
];
