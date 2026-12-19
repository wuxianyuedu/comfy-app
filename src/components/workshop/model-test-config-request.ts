// ── 「测试模型能力」页签的纯逻辑 / 常量（#3590）──────────────────────────
// 这页的定位：用工坊同款通道（/api/workshop-api/generate，远端模型按
// remoteModel 表 + 模式适配器直连）直接试已配置的模型。输入与输出都走
// 工坊那一条链 —— 下列几份只放纯函数与常量，DOM / 网络分居视图与 hook。
//
// #6444 拆件：契约与常量（`-contract`）/ 候选与输入行（`-candidates`）/
// 请求组装与视图派生（`-request`）三份。

// 工坊那一条链 —— 本文件只放它的纯函数与常量，DOM / 网络分居视图与 hook。

import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";
import { debugBodyOf, type ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import {
  RESOLUTION_TIERS,
  alignMultipleOf,
  megapixelsOf,
  resolutionDims,
  sceneFromMode,
} from "~/lib/media/size-presets";

import type { ModelTestKind, ModelTestValues } from "./model-test-config-contract";
import { numericValue, seedValue, workflowSupportsMode } from "./model-test-config-candidates";

/** 组装生图请求（generation-client `apiGenerateImage` 的入参形状）。
 *  只收通道承接集合里的键；没填的键不带（服务端按「没带」回落）。
 *  `referenceImages`（#3949 需求 6/7）：参考图契约口的多张取值——首张照旧走
 *  `image`（既有单图适配器不受影响），整组以 `images` 数组随请求下发。 */
export function assembleImageRequest(opts: {
  mode: string;
  model: string;
  referenceImages?: Array<string>;
  values: ModelTestValues;
}): {
  aspectRatio?: string;
  image?: string;
  images?: Array<string>;
  megapixels?: string;
  mode: string;
  model: string;
  multiple?: number;
  negative?: string;
  prompt: string;
  resolution?: string;
  seed?: number;
} {
  const v = opts.values;
  const multiple = numericValue(v.multiple);
  const seed = seedValue(v.seed);
  const refs = (opts.referenceImages ?? []).map((s) => s.trim()).filter((s) => s !== "");
  const firstRef = refs[0];
  return {
    model: opts.model,
    mode: opts.mode,
    prompt: v.prompt?.trim() ?? "",
    ...(v.negative?.trim() ? { negative: v.negative.trim() } : {}),
    ...(v["aspect-ratio"]?.trim() ? { aspectRatio: v["aspect-ratio"].trim() } : {}),
    ...(v.megapixels?.trim() ? { megapixels: v.megapixels.trim() } : {}),
    ...(v.resolution?.trim() ? { resolution: v.resolution.trim() } : {}),
    ...(multiple === undefined ? {} : { multiple }),
    /* 参考图组（#3949 需求 6/7）：首张照旧走 `image`（既有单图适配器不受
     * 影响），整组以 `images` 数组随请求下发。 */
    ...(firstRef === undefined
      ? v.image?.trim()
        ? { image: v.image.trim() }
        : {}
      : { image: firstRef }),
    ...(refs.length > 0 ? { images: refs } : {}),
    ...(seed === undefined ? {} : { seed }),
  };
}

/** 组装视频提交请求（`apiSubmitVideo` 的入参形状）。首帧走统一输入的
 *  first-frame；duration 组装成秒数；种子非负整数才带（0 合法，#3783）。 */
export function assembleVideoRequest(opts: {
  mode: string;
  model: string;
  values: ModelTestValues;
}): {
  duration?: number;
  image?: string;
  mode: string;
  model: string;
  negative?: string;
  prompt: string;
  seed?: number;
} {
  const v = opts.values;
  const duration = numericValue(v.duration);
  const seed = seedValue(v.seed);
  return {
    model: opts.model,
    mode: opts.mode,
    prompt: v.prompt?.trim() ?? "",
    ...(v.negative?.trim() ? { negative: v.negative.trim() } : {}),
    ...(v["first-frame"]?.trim() ? { image: v["first-frame"].trim() } : {}),
    ...(duration === undefined ? {} : { duration }),
    ...(seed === undefined ? {} : { seed }),
  };
}

/* ── 左栏「所有模式」页签（#3635）─────────────────────────────────────
 * 页签清单 = 当前用途分类下的**全部生成类**工作流类型（与「模型适配」页的
 * availableModes 同一份出处）；页签上的模型数 = 候选里**配了该模式适配器**
 * 的条目数（没配适配器的模型走通道默认映射，不计入任何模式 —— 计入会让
 * 每个页签的数字都一样，页签间就分不出差异了）。 */

export type ModeTab = {
  /** 中文名（文生图 / 图像编辑 …），来自工作流类型注册表。 */
  label: string;
  /** 模式码（T2I / I2V / T2V …），即生成请求里带的 mode。 */
  mode: string;
  /** 配了该模式适配器的候选模型数。 */
  modelCount: number;
};

/** 候选模型的适配器索引：模型名 → 它已配置的模式适配器清单。 */
export type AdaptersByModel = Record<string, ReadonlyArray<{ mode: string }>>;

export function modeTabsForKind(
  kind: ModelTestKind,
  adaptersByModel: AdaptersByModel,
  /** 工作流候选（#4080 评论 4）：按 modes 声明计入页签徽标 —— 本地模型也
   *  要在「N 模型」里可见，否则只有工作流候选的页签会显示 0 模型。 */
  workflowCandidates: ReadonlyArray<WorkshopWorkflowOption> = [],
): Array<ModeTab> {
  const modelsByMode = new Map<string, number>();
  for (const adapters of Object.values(adaptersByModel)) {
    for (const mode of new Set(adapters.map((a) => a.mode))) {
      modelsByMode.set(mode, (modelsByMode.get(mode) ?? 0) + 1);
    }
  }
  const candidatesByMode = new Map<string, number>();
  for (const workflow of workflowCandidates) {
    for (const type of ALL_WORKFLOW_TYPES) {
      if (type.isGenerative && workflowSupportsMode(workflow, type.code)) {
        candidatesByMode.set(type.code, (candidatesByMode.get(type.code) ?? 0) + 1);
      }
    }
  }
  return ALL_WORKFLOW_TYPES.filter((t) => t.isGenerative && t.category === kind).map((t) => ({
    mode: t.code,
    label: t.label,
    modelCount: (modelsByMode.get(t.code) ?? 0) + (candidatesByMode.get(t.code) ?? 0),
  }));
}

/** 用途的默认模式：该分类下第一个生成类类型码（image → T2I、video → T2V）。
 *  左栏页签常显，模式必须有初值才能让「选模型 → 填输入」的表单一次成立。 */
export function defaultModeForKind(kind: ModelTestKind): string {
  return ALL_WORKFLOW_TYPES.find((t) => t.isGenerative && t.category === kind)?.code ?? "";
}

/* ── 左栏「生成中」标记（ISSUE #4838）─────────────────────────────────
 * 运行态按「用途 + 模式 + 模型」一格一份、不同模型可同时测试 —— 把**全部格**
 * 的生成中状态聚合成一份只读索引，左栏三处（用途页签 / 模式列表 / 模型下拉）
 * 的「生成中」徽标与计数都读它，不在三处各写一遍过滤。 */

/** 生成中的模型索引（全部格聚合）。 */
export type GeneratingIndex = {
  /** 键 = 用途，值 = 该用途下生成中的模型数（按模型取值去重：同一模型在
   *  多个模式各开一格时，用途页签不重复计数）。 */
  byKind: Record<ModelTestKind, number>;
  /** 键 = `${kind}::${mode}`，值 = 该模式下生成中的模型数（一格即一个
   *  模型取值，天然不重）。 */
  byMode: Record<string, number>;
  /** 正在生成的模型取值集合（模型名或 `wf::<id>`）。 */
  models: ReadonlySet<string>;
};

/** 聚合各格的生成中状态。只认能解析出用途与模型取值的格键，坏键跳过。
 *  格键 = `${kind}::${mode}::${modelValue}`，而模型取值本身可含 `::`
 *  （工作流候选 `wf::<id>`）—— 不能无脑 `split("::")`，按前两个分隔符切。 */
export function summarizeGeneratingSessions(
  sessions: Record<string, { generating: boolean }>,
): GeneratingIndex {
  const byKind: Record<ModelTestKind, number> = { image: 0, video: 0, chat: 0 };
  const byMode: Record<string, number> = {};
  const seenByKind: Record<ModelTestKind, Set<string>> = {
    image: new Set<string>(),
    video: new Set<string>(),
    chat: new Set<string>(),
  };
  const models = new Set<string>();
  for (const [key, session] of Object.entries(sessions)) {
    if (!session.generating) {
      continue;
    }
    const first = key.indexOf("::");
    const second = first === -1 ? -1 : key.indexOf("::", first + 2);
    if (first === -1 || second === -1) {
      continue;
    }
    const kind = key.slice(0, first);
    const mode = key.slice(first + 2, second);
    const model = key.slice(second + 2);
    if ((kind !== "image" && kind !== "video" && kind !== "chat") || model === "") {
      continue;
    }
    models.add(model);
    if (!seenByKind[kind].has(model)) {
      seenByKind[kind].add(model);
      byKind[kind] += 1;
    }
    const modeKey = `${kind}::${mode}`;
    byMode[modeKey] = (byMode[modeKey] ?? 0) + 1;
  }
  return { byKind, byMode, models };
}
/** 尺寸默认档：比例首档（1:1 正方）+ 分辨率首档（1k）。 */
export const MODEL_TEST_DEFAULT_RATIO = "1:1";
export const MODEL_TEST_DEFAULT_RESOLUTION = RESOLUTION_TIERS[0];

/** 尺寸的默认取值（ISSUE #3742「给一个最常用的默认选项」）：1:1 + 1K
 *  （与工作流库的首档默认同源；分辨率档位名随 `resolution`、按场景尺寸表
 *  换算出的总像素随 `megapixels`、对齐倍数随 `multiple` 一并预置）。视频
 *  模式的 API 通道不承接尺寸，不给默认。 */
export function defaultSizeValues(mode: string): ModelTestValues {
  if (sceneFromMode(mode) !== "image") {
    return {};
  }
  const dims = resolutionDims("image", 1, MODEL_TEST_DEFAULT_RESOLUTION);
  return {
    "aspect-ratio": MODEL_TEST_DEFAULT_RATIO,
    megapixels: String(megapixelsOf(dims)),
    multiple: String(alignMultipleOf(dims)),
    resolution: MODEL_TEST_DEFAULT_RESOLUTION,
  };
}

/** 工作流候选的「本地提交」预览体（#4080 评论 8）：统一输入表单里**非空**的
 *  键原样列出（提示词 / 负向 / 尺寸四键 / 种子 / 时长 / 首帧…）—— 生成前就
 *  能看到尺寸这类值进了提交参数；data URL 长值由 debugBodyOf 截断。 */
export function workflowPreviewBody(values: ModelTestValues): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    const text = value.trim();
    if (text !== "") {
      out[key] = text;
    }
  }
  return out;
}

/* ── 请求读数行的组装（测试页三处共用：ISSUE #3799 / #3949 需求 8 / #3995）─ */

/** 请求体组装的唯一入口（#3949 需求 8）：本地提交行、生成前预览、真实调用
 *  三处共用同一份组装结果 —— 三处各拼一套必然漂移。从 use-model-test 拆来
 *  （§12.13：宿主文件越过行数硬闸）。 */
export function buildRequestBodies(input: {
  kind: ModelTestKind;
  mode: string;
  model: string;
  referenceImages: Array<string>;
  values: ModelTestValues;
}): {
  imageBody: ReturnType<typeof assembleImageRequest> | null;
  videoBody: ReturnType<typeof assembleVideoRequest> | null;
} {
  return {
    imageBody:
      input.kind === "image"
        ? assembleImageRequest({
            mode: input.mode,
            model: input.model,
            referenceImages: input.referenceImages,
            values: input.values,
          })
        : null,
    videoBody:
      input.kind === "video"
        ? assembleVideoRequest({ mode: input.mode, model: input.model, values: input.values })
        : null,
  };
}

/** 本地提交 / 生成前预览共用的那一行请求读数（端点固定为 relay）。
 *  形状同 `ApiCallDebugRow`（ISSUE #3791 / #3949 需求 8）。 */
export function relayDebugRow(kind: ModelTestKind, body: Record<string, unknown>): ApiCallDebugRow {
  return {
    body: debugBodyOf({ kind, debug: true, ...body }),
    durationMs: null,
    endpoint: "/api/workshop-api/generate",
    excerpt: null,
    ok: true,
    phase: "relay",
    status: null,
  };
}
