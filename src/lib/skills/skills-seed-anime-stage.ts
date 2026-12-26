/**
 * 内置动漫阶段策略 Skill 种子（FR-AG-03）：
 *   在画风提示词之外，通过 defaultParams 的阶段策略字段声明评审阈值、重试轮数、
 *   角色定妆照张数与候选张数；run 启动时选一个 skill 即整套阶段参数随之生效。
 *   新增一条记录即可扩展，无需改 run 引擎代码。
 */
import type { SkillSeed } from "~/lib/core/repository-skill";

export const skillsSeedAnimeStage: Array<SkillSeed> = [
  {
    category: "style",
    defaultParams: {
      candidateCount: 3,
      cfg: 7,
      height: 1216,
      maxRetry: 2,
      portraitCount: 2,
      reviewThreshold: 3.8,
      sampler: "euler_ancestral",
      scheduler: "normal",
      stages: {
        review: { maxRetry: 2, reviewThreshold: 3.8 },
        shots: { params: { cfg: 7, height: 1216, steps: 30, width: 832 } },
      },
      steps: 30,
      width: 832,
    },
    description:
      "赛璐璐 TV 动画阶段策略：平涂二分阴影、清晰线稿、有限动画节奏，含评审阈值与定妆照张数",
    icon: "clapperboard",
    name: "赛璐璐 TV 动画",
    negativePrompt:
      "3d render, painterly, soft gradient shading, blurry lineart, low quality, deformed, extra limbs, watermark, text",
    promptTemplate:
      "classic TV cel animation, crisp clean lineart, flat cel colors, two-tone hard-edged shadows, limited animation rhythm, {subject}, high detail",
    slug: "anime-cel-tv",
    sortOrder: 137,
    tags: ["日系动漫", "赛璐璐", "TV动画", "阶段策略", "有限动画"],
  },
  {
    category: "style",
    defaultParams: {
      candidateCount: 2,
      cfg: 7,
      height: 1216,
      maxRetry: 2,
      portraitCount: 3,
      reviewThreshold: 3.6,
      sampler: "euler_ancestral",
      scheduler: "normal",
      stages: {
        review: { maxRetry: 2, reviewThreshold: 3.6 },
        shots: { params: { cfg: 7, height: 1216, steps: 28, width: 832 } },
      },
      steps: 28,
      width: 832,
    },
    description:
      "三渲二阶段策略：3D 模型平面卡通着色与干净描边、略低帧率动作，含评审阈值与定妆照张数",
    icon: "box",
    name: "三渲二",
    negativePrompt:
      "2d hand-drawn, painterly, noisy sketch, soft realistic shading, low quality, deformed, extra limbs, watermark, text",
    promptTemplate:
      "3D cel-shaded anime, 3D models rendered with flat toon shading, clean outlines, slightly low frame-rate motion, game cinematic look, {subject}, high detail",
    slug: "anime-3d-cel-stage",
    sortOrder: 138,
    tags: ["日系动漫", "三渲二", "卡通渲染", "阶段策略", "3D"],
  },
  {
    category: "style",
    defaultParams: {
      candidateCount: 4,
      cfg: 7.5,
      height: 1280,
      maxRetry: 2,
      portraitCount: 2,
      reviewThreshold: 3.5,
      sampler: "euler_ancestral",
      scheduler: "normal",
      stages: {
        review: { maxRetry: 2, reviewThreshold: 3.5 },
        shots: { params: { cfg: 7.5, height: 1280, steps: 28, width: 720 } },
      },
      steps: 28,
      width: 720,
    },
    description: "竖屏漫剧阶段策略：9:16 近景情绪构图、动态漫画感与强表情，含评审阈值与定妆照张数",
    icon: "smartphone",
    name: "竖屏漫剧",
    negativePrompt:
      "horizontal widescreen, landscape composition, low quality, blurry, deformed, extra limbs, watermark, text",
    promptTemplate:
      "vertical 9:16 short-form anime drama, emotional close-up framing, dynamic comic panel composition, bold expressions, {subject}, high detail",
    slug: "anime-vertical-drama",
    sortOrder: 139,
    tags: ["日系动漫", "竖屏漫剧", "短剧", "阶段策略", "9:16"],
  },
];
