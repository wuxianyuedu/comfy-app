// ── 历史卡片「一眼可见」的三项元数据（纯函数，无 React / 无网络）──
//
// 这些值原本只在 task.detail 里现算（详情弹窗的参数表），历史列表卡拿不到。
// 列表卡要直接显示参考图 / 尺寸 / 视频时长，服务端 task.list 与详情弹窗
// 必须读同一份派生 —— 两处各写一遍的漂移形态是「详情有、卡片没有」，
// 没有任何红灯，只能靠人肉对比。所以判据收在本模块，两边的展示层只排版。

import { asRecord, isRecord } from "~/lib/is-record";

type RawInput = { name: string; nodeId?: string; value: unknown };

/** params.workflowInputs 的读取视图：只保留有名字的对象项，不臆造。 */
function inputsOf(params: Record<string, unknown>): Array<RawInput> {
  const raw = params.workflowInputs;
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Array<RawInput> = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== "string") {
      continue;
    }
    out.push({
      name: item.name,
      nodeId: typeof item.nodeId === "string" ? item.nodeId : undefined,
      value: item.value,
    });
  }
  return out;
}

/** 图片文件名判据：字符串且以常见图片扩展名结尾（种子 / 尺寸不会命中）。 */
export function isImageFilenameValue(value: unknown): value is string {
  return typeof value === "string" && /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(value.trim());
}

/**
 * 本次任务实际用到的参考图文件名（去重保序）。四处来源按序并入：
 * ① `params.inputImage`（画布通路单文件）；② 任务行 `referenceImages` 列；
 * ③ `params.referenceImages`；④ `params.workflowInputs` 反推 —— 存量任务
 * 前三处都没落，参考图只躺在 pin 值里。反推认装载计划端点或
 * `workshop-ref-` 上传形态，并排除首帧 / 尾帧 / 画布主图同名值。
 */
export function deriveReferenceImageNames(source: {
  params?: unknown;
  referenceImages?: unknown;
}): Array<string> {
  const params = asRecord(source.params) ?? {};
  const out: Array<string> = [];
  const push = (value: unknown): void => {
    if (typeof value === "string" && value.trim() !== "" && !out.includes(value)) {
      out.push(value);
    }
  };
  push(params.inputImage);
  if (Array.isArray(source.referenceImages)) {
    for (const item of source.referenceImages) {
      push(item);
    }
  }
  if (Array.isArray(params.referenceImages)) {
    for (const item of params.referenceImages) {
      push(item);
    }
  }
  const claimed = new Set(out);
  const plan = asRecord(params.referenceLoaderPlan) ?? {};
  const reserved = new Set(
    [params.firstFrame, params.lastFrame, params.inputImage].filter(
      (value): value is string => typeof value === "string",
    ),
  );
  for (const input of inputsOf(params)) {
    const value = input.value;
    if (!isImageFilenameValue(value) || reserved.has(value) || claimed.has(value)) {
      continue;
    }
    const endpoint = `${input.nodeId ?? ""}::${input.name}`;
    if (plan[endpoint] !== undefined || value.startsWith("workshop-ref-")) {
      claimed.add(value);
      out.push(value);
    }
  }
  return out;
}

/** 「尺寸」族 pin 名 —— 与详情参数表的尺寸口同一组，作者连线中英文都兜。 */
const SIZE_PIN_NAMES = new Set([
  "aspect_ratio",
  "aspect-ratio",
  "megapixels",
  "multiple",
  "width",
  "height",
  "resolution",
]);

function displayValue(value: unknown): string | null {
  if (typeof value === "string") {
    return value.trim() === "" ? null : value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

/**
 * 卡片上那枚「尺寸」短标签：优先顶层 size（工坊直接给的整体值），
 * 其次 workflowInputs 的 width/height（像素），再退 aspect_ratio + megapixels
 * （MiniMax H3 那类按比例 + 百万像素提交的工作流），最后把尺寸族 pin 列出来。
 * 一项都读不到返回 null —— 不臆造尺寸。
 */
export function deriveSizeText(params: unknown): string | null {
  const p = asRecord(params) ?? {};
  const direct = displayValue(p.size) ?? displayValue(p.resolution);
  if (direct !== null) {
    return direct;
  }
  const inputs = inputsOf(p);
  const pinValue = (name: string): unknown => inputs.find((item) => item.name === name)?.value;
  const width = displayValue(pinValue("width"));
  const height = displayValue(pinValue("height"));
  if (width !== null && height !== null) {
    return `${width}×${height}`;
  }
  const aspect = displayValue(pinValue("aspect_ratio")) ?? displayValue(pinValue("aspect-ratio"));
  const megapixels = displayValue(pinValue("megapixels"));
  if (aspect !== null && megapixels !== null) {
    return `${aspect} · ${megapixels}MP`;
  }
  const parts: Array<string> = [];
  for (const input of inputs) {
    if (!SIZE_PIN_NAMES.has(input.name)) {
      continue;
    }
    const value = displayValue(input.value);
    if (value !== null) {
      parts.push(`${input.name} ${value}`);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function trimNumber(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/**
 * 卡片上那枚「时长」短标签：优先顶层 duration（工坊对外口，秒），
 * 字符串自带单位（如 `5s` / `5秒`）原样保留；再读 workflowInputs 的
 * duration / frames —— 帧数有 fps 时换算成秒，没有就如实报帧数，不猜帧率。
 */
export function deriveDurationText(params: unknown): string | null {
  const p = asRecord(params) ?? {};
  const inputs = inputsOf(p);
  const valueOf = (key: string): unknown => {
    const direct = p[key];
    if (direct !== undefined && direct !== null && direct !== "") {
      return direct;
    }
    return inputs.find((item) => item.name === key)?.value;
  };
  const duration = valueOf("duration");
  if (typeof duration === "number" && Number.isFinite(duration)) {
    return `${trimNumber(duration)}s`;
  }
  if (typeof duration === "string" && duration.trim() !== "") {
    const text = duration.trim();
    return /^(?:\d+(?:\.\d+)?)(?:s|秒)$/i.test(text) ? text : `${text}s`;
  }
  const frames = valueOf("frames");
  const frameCount =
    typeof frames === "number" && Number.isFinite(frames)
      ? frames
      : typeof frames === "string" && /^\d+$/.test(frames.trim())
        ? Number(frames.trim())
        : null;
  if (frameCount === null) {
    return null;
  }
  const fpsValue = valueOf("fps");
  const fps = typeof fpsValue === "number" && fpsValue > 0 ? fpsValue : null;
  return fps === null ? `${frameCount} 帧` : `${trimNumber(frameCount / fps)}s`;
}
