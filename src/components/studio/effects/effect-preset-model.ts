/**
 * 特效预设的结构化模型（规范 17 §17.2 ①配置层：常量 + 纯派生，无 React / 副作用）。
 *
 * 商业级 2D 特效资产不只是提示词：阶段、运动、粒子、时长、循环与配色决定
 * 它能否进入序列帧 / 引擎 SubUV 链路。这里统一收口，12 个分类文件只描述
 * 「这一种特效长什么样」，其余由 defineEffect 补齐可检索、可导出的元数据。
 */
import type { ResearchPreset } from "~/components/studio/research/research-preset-types";

type EffectCategoryKey =
  | "elemental"
  | "energy"
  | "combat"
  | "weather"
  | "particles"
  | "transition"
  | "stylized"
  | "postfx"
  | "magic"
  | "game"
  | "cg"
  | "ui";

type EffectLifecycle = "anticipation" | "active" | "impact" | "dissipate" | "loop" | "transition";

type EffectMotion = "expand" | "rise" | "fall" | "spin" | "flicker" | "flow" | "shatter" | "pulse";

type EffectParticles = "sparks" | "smoke" | "debris" | "liquid" | "light" | "none";

type EffectMetadata = {
  durationSeconds: number;
  lifecycle: EffectLifecycle;
  loop: boolean;
  motion: EffectMotion;
  palette: ReadonlyArray<string>;
  particles: EffectParticles;
};

export type EffectPreset = ResearchPreset & {
  category: EffectCategoryKey;
  metadata: EffectMetadata;
};

export const EFFECT_CATEGORIES: ReadonlyArray<{ key: EffectCategoryKey; label: string }> = [
  { key: "elemental", label: "元素" },
  { key: "energy", label: "能量" },
  { key: "combat", label: "战斗打击" },
  { key: "weather", label: "天气环境" },
  { key: "particles", label: "粒子抽象" },
  { key: "transition", label: "转场与 UI" },
  { key: "stylized", label: "风格化" },
  { key: "postfx", label: "后处理" },
  { key: "magic", label: "魔法自然" },
  { key: "game", label: "游戏反馈" },
  { key: "cg", label: "CG 合成" },
  { key: "ui", label: "UI 与符号" },
];

export const EFFECT_GROUPS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "all", label: "全部" },
  ...EFFECT_CATEGORIES,
];

export const EFFECT_PREFIX =
  "2D visual effect design sheet, game VFX concept art, cinematic effect, isolated effect element, high contrast, clean silhouette, detailed particles,";

export const EFFECT_SUFFIX =
  "transparent background, centered composition, full effect visible, no character, no text, no watermark";

export const EFFECT_NEGATIVE_PROMPT =
  "photo, realistic human, character, text, watermark, logo, UI frame, cluttered background, low contrast, blurry, duplicate, cropped effect, frame border";

const CATEGORY_METADATA: Record<EffectCategoryKey, EffectMetadata> = {
  elemental: {
    durationSeconds: 1.2,
    lifecycle: "active",
    loop: false,
    motion: "flow",
    palette: ["#fb7185", "#fbbf24", "#fff7ed"],
    particles: "sparks",
  },
  energy: {
    durationSeconds: 1,
    lifecycle: "active",
    loop: true,
    motion: "pulse",
    palette: ["#22d3ee", "#a78bfa", "#f5d0fe"],
    particles: "light",
  },
  combat: {
    durationSeconds: 0.6,
    lifecycle: "impact",
    loop: false,
    motion: "expand",
    palette: ["#f97316", "#facc15", "#7c2d12"],
    particles: "debris",
  },
  weather: {
    durationSeconds: 2.4,
    lifecycle: "loop",
    loop: true,
    motion: "fall",
    palette: ["#7dd3fc", "#e0f2fe", "#334155"],
    particles: "none",
  },
  particles: {
    durationSeconds: 1.6,
    lifecycle: "loop",
    loop: true,
    motion: "flow",
    palette: ["#a78bfa", "#22d3ee", "#fdf4ff"],
    particles: "light",
  },
  transition: {
    durationSeconds: 0.8,
    lifecycle: "transition",
    loop: false,
    motion: "expand",
    palette: ["#ffffff", "#a78bfa", "#111827"],
    particles: "none",
  },
  stylized: {
    durationSeconds: 1,
    lifecycle: "active",
    loop: false,
    motion: "pulse",
    palette: ["#fb7185", "#fbbf24", "#a78bfa"],
    particles: "sparks",
  },
  postfx: {
    durationSeconds: 1.5,
    lifecycle: "loop",
    loop: true,
    motion: "flow",
    palette: ["#22d3ee", "#f472b6", "#111827"],
    particles: "none",
  },
  magic: {
    durationSeconds: 1.8,
    lifecycle: "active",
    loop: false,
    motion: "rise",
    palette: ["#c084fc", "#67e8f9", "#fef3c7"],
    particles: "light",
  },
  game: {
    durationSeconds: 0.7,
    lifecycle: "impact",
    loop: false,
    motion: "pulse",
    palette: ["#facc15", "#fb7185", "#a78bfa"],
    particles: "sparks",
  },
  cg: {
    durationSeconds: 2,
    lifecycle: "active",
    loop: false,
    motion: "flow",
    palette: ["#f97316", "#64748b", "#0f172a"],
    particles: "smoke",
  },
  ui: {
    durationSeconds: 1,
    lifecycle: "loop",
    loop: true,
    motion: "pulse",
    palette: ["#22d3ee", "#a78bfa", "#f8fafc"],
    particles: "light",
  },
};

const PALETTES = {
  fire: ["#f97316", "#facc15", "#fff7ed"],
  ice: ["#67e8f9", "#bae6fd", "#e0f2fe"],
  lightning: ["#a78bfa", "#e9d5ff", "#ffffff"],
  water: ["#38bdf8", "#7dd3fc", "#e0f2fe"],
  nature: ["#4ade80", "#bef264", "#ecfccb"],
  dark: ["#7c3aed", "#1e1b4b", "#020617"],
  gold: ["#fbbf24", "#fef3c7", "#f59e0b"],
} as const;

type EffectInput = {
  category: EffectCategoryKey;
  description: string;
  id: string;
  metadata?: Partial<EffectMetadata>;
  name: string;
  prompt: string;
  tags: ReadonlyArray<string>;
};

function inferredMetadata(input: EffectInput): EffectMetadata {
  const base = CATEGORY_METADATA[input.category];
  const text = `${input.prompt} ${input.tags.join(" ")}`.toLowerCase();
  let particles = base.particles;
  if (/smoke|mist|fog/.test(text)) {
    particles = "smoke";
  } else if (/water|splash|liquid|foam/.test(text)) {
    particles = "liquid";
  } else if (/debris|chunk|shard|stone|rock/.test(text)) {
    particles = "debris";
  } else if (/spark|ember|fire|flame/.test(text)) {
    particles = "sparks";
  } else if (/glow|light|star|neon|holy/.test(text)) {
    particles = "light";
  }

  let palette: ReadonlyArray<string> = base.palette;
  if (/fire|flame|ember|explosion/.test(text)) {
    palette = PALETTES.fire;
  } else if (/ice|frost|snow|cryo/.test(text)) {
    palette = PALETTES.ice;
  } else if (/lightning|plasma|electric/.test(text)) {
    palette = PALETTES.lightning;
  } else if (/water|rain|splash|fluid/.test(text)) {
    palette = PALETTES.water;
  } else if (/leaf|nature|heal|forest|wind/.test(text)) {
    palette = PALETTES.nature;
  } else if (/dark|curse|shadow|void/.test(text)) {
    palette = PALETTES.dark;
  } else if (/holy|gold|sacred/.test(text)) {
    palette = PALETTES.gold;
  }

  return { ...base, palette, particles, ...input.metadata };
}

const LIFECYCLE_LABEL: Record<EffectLifecycle, string> = {
  anticipation: "起手",
  active: "持续",
  impact: "命中",
  dissipate: "消散",
  loop: "循环",
  transition: "转场",
};

const MOTION_LABEL: Record<EffectMotion, string> = {
  expand: "扩散",
  rise: "上升",
  fall: "下落",
  spin: "旋转",
  flicker: "闪烁",
  flow: "流动",
  shatter: "碎裂",
  pulse: "脉冲",
};

const PARTICLE_LABEL: Record<EffectParticles, string> = {
  sparks: "火花",
  smoke: "烟雾",
  debris: "碎片",
  liquid: "液体",
  light: "光点",
  none: "无粒子",
};

function metadataText(meta: EffectMetadata): string {
  const loop = meta.loop ? "循环" : "单次";
  return `${LIFECYCLE_LABEL[meta.lifecycle]} · ${MOTION_LABEL[meta.motion]} · ${PARTICLE_LABEL[meta.particles]} · ${String(meta.durationSeconds)}s · ${loop} · ${meta.palette.join("/")}`;
}

/** 卡片上那一行详情（ISSUE #6158）：配色是 3 个十六进制色值、宽度顶得上另外
 *  五个字段之和，141 张卡整页每一行都被它撑到截断。卡片只留「阶段 / 运动 /
 *  粒子 / 时长 / 循环」这五个可扫读的语义字段；配色仍在 `searchText`（检索）
 *  与 `buildEffectPrompt`（生成）里。 */
function metadataLabel(meta: EffectMetadata): string {
  const loop = meta.loop ? "循环" : "单次";
  return `${LIFECYCLE_LABEL[meta.lifecycle]} · ${MOTION_LABEL[meta.motion]} · ${PARTICLE_LABEL[meta.particles]} · ${String(meta.durationSeconds)}s · ${loop}`;
}

export function defineEffect(input: EffectInput): EffectPreset {
  const metadata = inferredMetadata(input);
  return { ...input, local: true, metadata, searchText: metadataText(metadata) };
}

export function effectMetadataLabel(preset: EffectPreset): string {
  return metadataLabel(preset.metadata);
}

export function buildEffectPrompt(preset: EffectPreset): string {
  const meta = preset.metadata;
  return [
    EFFECT_PREFIX,
    preset.prompt,
    `${meta.lifecycle} phase`,
    `${meta.motion} motion`,
    `${meta.particles} particles`,
    `${String(meta.durationSeconds)} seconds`,
    meta.loop ? "seamless loop" : "single hit",
    `palette ${meta.palette.join(" ")}`,
    EFFECT_SUFFIX,
  ].join(", ");
}

export function buildEffectNegative(): string {
  return EFFECT_NEGATIVE_PROMPT;
}
