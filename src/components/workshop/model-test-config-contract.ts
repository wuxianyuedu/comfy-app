// ── 「测试模型能力」页签的纯逻辑 / 常量（#3590）──────────────────────────
// 这页的定位：用工坊同款通道（/api/workshop-api/generate，远端模型按
// remoteModel 表 + 模式适配器直连）直接试已配置的模型。输入与输出都走
// 工坊那一条链 —— 下列几份只放纯函数与常量，DOM / 网络分居视图与 hook。
//
// #6444 拆件：契约与常量（`-contract`）/ 候选与输入行（`-candidates`）/
// 请求组装与视图派生（`-request`）三份。

// 工坊那一条链 —— 本文件只放它的纯函数与常量，DOM / 网络分居视图与 hook。

import type { WorkshopInputType } from "~/lib/workshop/remote-model-adapter";
import { isWorkshopInputType } from "~/lib/workshop/remote-model-adapter";

/** 本页可测的用途。工坊 API 通道目前有 image / video 两条；chat（#4080）走
 *  LLM 补全（本地 Ollama 与远端 chat 模型都可测）。 */
/* SAFETY: 类型断言已复核 */
export const MODEL_TEST_KINDS = ["image", "video", "chat"] as const;
export type ModelTestKind = (typeof MODEL_TEST_KINDS)[number];

/** 测试页的输入方式：统一输入 / JSON 粘贴 / 工作流原生 IO（仅本地工作流候选）。 */
export type ModelTestInputMode = "json" | "native" | "unified";

/** 会话格键：用途 + 模式 + 模型（候选值 = 模型名 / `wf::<id>`）。并排对比与
 *  运行记录都靠它定位「哪一格」，格式只有这一处定义（#5716）。 */
export function modelTestSessionKey(kind: ModelTestKind, mode: string, model: string): string {
  return `${kind}::${mode}::${model}`;
}

/** 工坊工作流清单的查询键（测试模型候选与「未封装工作流」提示共用同一份
 *  缓存；#5713 收口，避免两处各写一份字面量而漂移）。 */
export const MODEL_TEST_WORKFLOWS_QUERY_KEY = ["workshop", "workflows", "model-test"] as const;

export const MODEL_TEST_KIND_LABELS: Record<ModelTestKind, string> = {
  image: "图片",
  video: "视频",
  chat: "对话",
};

/**
 * 候选目录的三份取数各自的失败读数（#5709）：null = 这份查询本轮没失败。
 * 候选是「配置 + 本地工作流 + 模式契约」的并集，任何一份失败都不能被读成
 * 「真的没有候选」—— 视图按它显示错误 / 部分失败与重试。
 */
export type ModelTestCatalogErrors = {
  adapters: string | null;
  config: string | null;
  contracts: string | null;
  workflows: string | null;
};

/** 从会话键反解目标格（格式 `kind::mode::model`；工作流候选的 `wf::id` 自带 `::`，
 *  因此只按前两个分隔符切）。解析失败返回 null。 */
export function parseModelTestSessionKey(key: string): {
  kind: ModelTestKind;
  mode: string;
  model: string;
} | null {
  const first = key.indexOf("::");
  if (first <= 0) {
    return null;
  }
  const second = key.indexOf("::", first + 2);
  if (second === -1) {
    return null;
  }
  const kind = key.slice(0, first);
  if (kind !== "image" && kind !== "video" && kind !== "chat") {
    return null;
  }
  const model = key.slice(second + 2);
  if (model === "") {
    return null;
  }
  return { kind, mode: key.slice(first + 2, second), model };
}

/** 提示词的常用随机样本（ISSUE #3742：随机按钮从这里取）。 */
export const PROMPT_PRESETS = [
  "一只柯基犬在草地上奔跑，阳光明媚，毛发细节丰富，照片级真实感",
  "赛博朋克城市夜景，霓虹灯与雨后街道倒影，电影感构图",
  "水彩风格的猫头鹰特写，白色背景，柔和笔触，插画",
  "云雾缭绕的中国山水画，水墨风格，留白意境",
  "未来感电动跑车，产品摄影，棚拍灯光，深色背景",
  "日式庭院里的樱花树，花瓣飘落，柔和晨光，动画电影质感",
] as const;

/** 随机取一条常用提示词（随机按钮的落点；随机源可注入便于测试）。 */
export function randomPromptFor(rand: () => number = Math.random): string {
  const picked = PROMPT_PRESETS[Math.floor(rand() * PROMPT_PRESETS.length)];
  return picked ?? PROMPT_PRESETS[0];
}

/** 表单值：按统一输入类型收值。数字类（multiple / duration / seed）也先存
 *  字符串 —— 输入中途不能被 Number("") 折成 0，组装时再转。 */
/** 测试页 seed 行「控件后行为」四态在表单值里的键（不是 ComfyUI 输入口，故独立于
 *  `WorkshopInputType`；下发时折成 `control_after_generate`，见 #6458）。 */
export const SEED_MODE_VALUE_KEY = "seed-mode";

/** 一格统一输入表单的取值：按输入类型收值，外加 seed 四态这一非端口键。 */
export type ModelTestValues = Partial<Record<WorkshopInputType, string>> & {
  "seed-mode"?: string;
};

/** 对话测试的采样参数（与图片 / 视频工作流输入分开）。 */
export type ChatParameters = {
  maxTokens: number;
  systemPrompt: string;
  temperature: number;
  topP: number;
};

/** 商业 playground 常用默认值；恢复默认也回到这份。 */
export const DEFAULT_CHAT_PARAMETERS: ChatParameters = {
  maxTokens: 2048,
  systemPrompt: "",
  temperature: 0.7,
  topP: 1,
};

/** 统一输入值的白名单过滤（#4841 起两处共用同一条判据）：只收测试页承接的
 *  输入类型、且值是非空字符串。JSON 粘贴侧（use-model-test-json）与历史页
 *  「重试」的预填侧（use-model-test 的 applyReprintPrefill）都从这里过 ——
 *  两侧各写一份过滤，键集合迟早漂移。 */
export function pickWorkshopInputValues(raw: Record<string, unknown>): Partial<ModelTestValues> {
  const patch: Partial<ModelTestValues> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isWorkshopInputType(key) || typeof value !== "string" || value.trim() === "") {
      continue;
    }
    patch[key] = value;
  }
  return patch;
}

/** 统一输入的当前值 → JSON 输入模式的展示文本（ISSUE #4922）：形状与历史
 *  「复制去重投」的载荷一致（`{ mode, inputs }`），解析侧是 useApplyJsonValues
 *  —— 两端同步同走 `pickWorkshopInputValues` 这一条白名单过滤，测试页不承接的
 *  键与空值不进 JSON；默认档（尺寸族等）已在 values 里，会一并带出。 */
export function serializeModelTestJson(mode: string, values: ModelTestValues): string {
  return `${JSON.stringify({ mode, inputs: pickWorkshopInputValues({ ...values }) }, null, 2)}\n`;
}

/** 各用途在 API 通道里**真实承接**的统一输入集合（服务端
 *  `unifiedImageInputs` / `unifiedVideoInputs` 的镜像 —— 两边必须同步改，
 *  这里多给控件 = 用户填了却被通道静默丢掉，比不给更糟）。适配器映射行里
 *  落在集合外的类型渲染成「通道未承接」的禁用态。seed（ISSUE #3778）：
 *  生图通道新增承接 —— 抽卡种子的通行字段名就是 seed；视频通道同口径
 *  承接（ISSUE #3783），测试页视频模式的种子口随之可用。 */
export const RELAY_INPUT_TYPES: Record<ModelTestKind, ReadonlyArray<WorkshopInputType>> = {
  image: [
    "prompt",
    "negative",
    "aspect-ratio",
    "megapixels",
    "resolution",
    "multiple",
    "image",
    "seed",
  ],
  video: ["prompt", "negative", "first-frame", "duration", "seed"],
  /* 对话测试（#4080）：只有一条提示词，走 LLM 补全而不是图片/视频中继。 */
  chat: ["prompt"],
};

/** 本地（ComfyUI）通道承接的统一输入集合（#4080 评论 4：工作流提供的图片 /
 *  视频模型也进测试页）。与 RELAY_INPUT_TYPES 的分工：远端候选按 relay 集判
 *  「通道未承接」，工作流候选按这份集判 —— 集合是工坊封装层真实承接的对外口
 *  （prompt / negative / 尺寸族 / 参考图 / 首尾帧 / 时长 / 种子，见
 *  workflow-encapsulation 的 toContractValues）。 */
export const LOCAL_INPUT_TYPES: ReadonlyArray<WorkshopInputType> = [
  "prompt",
  "negative",
  "aspect-ratio",
  "megapixels",
  "resolution",
  "multiple",
  "image",
  "first-frame",
  "last-frame",
  "duration",
  "seed",
];

/** 统一输入类型 → 本页的控件形态（与 mode-contract 的 contractControlFor 同族：
 *  那份吃契约口 id，这份吃适配器行的输入类型）。 */
export type ModelTestControl =
  | "duration"
  | "image"
  | "megapixels"
  | "multiple"
  | "negative"
  | "number"
  | "prompt"
  | "ratio"
  | "resolution"
  | "text";

export function controlForInputType(type: WorkshopInputType): ModelTestControl {
  switch (type) {
    case "prompt": {
      return "prompt";
    }
    case "negative": {
      return "negative";
    }
    case "aspect-ratio": {
      return "ratio";
    }
    case "megapixels": {
      return "megapixels";
    }
    case "resolution": {
      return "resolution";
    }
    case "multiple": {
      return "multiple";
    }
    case "duration": {
      return "duration";
    }
    case "image":
    case "images":
    case "first-frame":
    case "last-frame":
    case "mask":
    case "depth":
    case "pose":
    case "lineart":
    case "edge": {
      return "image";
    }
    case "seed": {
      return "number";
    }
    case "lora-model":
    case "lora-weight": {
      return "text";
    }
    default: {
      /* 契约新增输入类型而这里还没接时，降到通用文本框：行为可读（行还在、能填），
       * 不静默变成「没有控件」。真正的提醒由适配器映射那侧的补齐单承担。 */
      return "text";
    }
  }
}

/** 统一输入里的「尺寸」复合口涉及的类型（比例 / 百万像素 / 分辨率 / 倍数）：
 *  不逐行渲染，由尺寸下拉（ShotSizePicker）一并承担。 */
export const SIZE_INPUT_TYPES: ReadonlyArray<WorkshopInputType> = [
  "aspect-ratio",
  "megapixels",
  "resolution",
  "multiple",
];
