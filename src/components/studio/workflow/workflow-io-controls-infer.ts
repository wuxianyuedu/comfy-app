// #6444 拆件：工作流 IO 的**控件推断**（类型判定 / 控件形态 / 数值边界）与类型常量集。
// 被标签拆分层与模式默认层引用，方向单一、无环。

import { upperToken } from "~/lib/upper-token";
import type { WorkflowIOEntry } from "~/lib/workflow/workflow-io-types";
import type { ControlKind } from "./workflow-io-controls";
import {
  isDimAspect,
  isDimHeight,
  isDimMegapixels,
  isDimMultiple,
  isDimWidth,
} from "./workflow-io-keywords";

export const LINK_ONLY = new Set([
  "MODEL",
  "CLIP",
  "VAE",
  "CONDITIONING",
  "LATENT",
  "CONTROL_NET",
  "SAMPLER",
  "SIGMAS",
  "GUIDER",
  "NOISE",
  "CLIP_VISION",
  "STYLE_MODEL",
  "UPSCALE_MODEL",
]);

/** 「图像以**文件**形式喂入」而非经连线的类型：`IMAGE` / `MASK` 是 ComfyUI 数据类型，`IMAGEUPLOAD` 是 ComfyUI 前端盖在文件选择槽位上的 widget 类型（`LoadImage` 的 `upload`、视频辅助节点的首帧选择器等）。两者都必须渲染上传控件 —— 否则喂图只能靠连线，作者暴露的文件选择 pin 会显示成一行死控件。
 */
export const IMAGE_TYPES = new Set(["IMAGE", "MASK", "IMAGEUPLOAD"]);

/** 下游该派生出**视频**节点的输出类型。 */
export const VIDEO_TYPES = new Set([
  "VIDEO",
  "VHS_FILENAMES",
  "VHS_VIDEOINFO",
  "VHS_AUDIO",
  "AUDIO",
]);

/** 当 workflowIO 条目没有显式的 ComfyUI 类型时（例如保存 IO 映射时 ComfyUI 离线），从 pin 名 / 标签 / 默认值把控件种类**捞回来**：width/height/steps/seed 仍渲染成数字步进器，aspect_ratio 这类 COMBO 形态仍渲染成下拉或文本，而不是一律纯文本。
 *  这条兜底修的是「DimensionControl 消失」那次回归：没有它，每个没类型的 widget 都落到 "text"，比例+清晰度组合控件也永远不出现。 */
/** 某个条目是否带**声明的** ComfyUI 类型。
 *  没有（缺失 / 空串 / `*`）意味着控件种类是**推出来的**，不保证与 ComfyUI
 *  真类型一致 —— `defaultInputValues` 据此不给推断出的数值控件造默认值。 */
export function hasDeclaredType(e: WorkflowIOEntry): boolean {
  const t = upperToken(e.type);
  return t.length > 0 && t !== "*";
}

/** 名字 / 标签带数值语义的 pin（尺寸 / 像素 / 倍数那几个已单独立项，这里不重复）。
 *
 *  与分组判据（`isDimWidth` / `isDimHeight` / `isDimMultiple` / `isDimMegapixels`）
 *  **共用一份名字表**——避免「分组认得出这个 pin，控件推断却认不出」的错位
 *  （分组判据认中文标签 宽度/高度/横向/纵向/倍数/倍率，控件推断原先只认英文整词）。 */
export function isNumericPinName(e: {
  label?: string | undefined;
  name?: string | undefined;
}): boolean {
  const name = (e.name ?? "").toLowerCase();
  const label = e.label ?? "";
  if (
    /\b(?:steps|seed|noise_seed|cfg|guidance|denoise|strength|weight|scale|batch|count|frames|length|duration|size|resolution)\b/.test(
      name,
    )
  ) {
    return true;
  }
  if (
    /步数|采样步数|随机种|引导系数|降噪|强度|权重|缩放|倍率|批次|数量|尺寸|分辨率|时长|帧数/.test(
      label,
    )
  ) {
    return true;
  }
  return false;
}

export function inferControlFromName(e: WorkflowIOEntry): ControlKind | null {
  if (typeof e.defaultValue === "number") {
    return Number.isInteger(e.defaultValue) ? "int" : "float";
  }
  /* 尺寸 / 像素 / 倍数：与 `inferDimensionGroup` 同一处判据。分组与控件推断共用
   * 同一张表，这样「宽度」这类中文标签既能被分组认出、也能被控件推断认出——
   * 控件推断原先只认英文整词，中文标签会退化成 text，于是「比例 + 清晰度」组合
   * 控件不出现（那条「DimensionControl 消失」回归的中文侧）。 */
  if (isDimWidth(e) || isDimHeight(e)) {
    return "int";
  }
  if (isDimMegapixels(e)) {
    return "float";
  }
  if (isDimMultiple(e)) {
    return "int";
  }
  /* 宽高比 / 比例：与分组判据同口径。有候选走 select，离线无候选走 text——
   * text 不会造值（payload 会过滤空串），比渲染成数字步进器更安全。 */
  if (isDimAspect(e)) {
    return Array.isArray(e.options) && e.options.length > 0 ? "select" : "text";
  }
  if (isNumericPinName(e)) {
    return "int";
  }
  return null;
}

/** 那些用**非标准类型**声明上传槽位的自定义节点上（例如 `upload` 被标成 `STRING`），这些 pin **名字**表示「选一个本地文件」。刻意只按名字判：ComfyUI 的 `LoadImage` 里 `image`（COMBO，上传后的文件名）与 `upload`（IMAGEUPLOAD，选择器）并存，光看 `image` **绝不能**变成上传按钮 —— 它是**结果**槽。
 */
export function isUploadPinName(e: { name?: string }): boolean {
  return /upload|file_?picker/.test((e.name ?? "").toLowerCase());
}

/** 给 pin 的类型芯片用的、实事求是的文字：用户口径「type 是什么就显示什么类型」—— 徽章必须打印 pin 真实声明的 ComfyUI 类型（`IMAGEUPLOAD` / `MASK` / `INT` …）；只有元数据里根本没有类型（ComfyUI 离线时保存的 IO）才回退到推导出的类型，绝不把 `COMBO` 之类已有类型改写成别的名义（否则「STRING 的行显示 INT」无从解释）。
 */
export function typeDisplay(type: string | undefined, fallback = "*"): string {
  const t = upperToken(type);
  return t.length > 0 ? t : fallback;
}

/** 决定某个暴露输入该渲染成哪种控件。 */
export function controlForEntry(e: WorkflowIOEntry): ControlKind {
  const type = (e.type ?? "*").toUpperCase();
  if (LINK_ONLY.has(type)) {
    return "link";
  }
  if (IMAGE_TYPES.has(type)) {
    return "image";
  }
  /* 上传位按 pin 名兜底：自定义节点常把「选择文件上传」槽声明成 STRING
   *  （甚至不带类型），只看 type 会把这一整行退化成文本框 —— 用户勾了
   *  `upload` 却只能手动敲文件名。声明成 STRING 的上传位没有别的语义，
   *  直接给上传控件；`image` 这类结果槽不在此列（见 isUploadPinName）。 */
  if (isUploadPinName(e)) {
    return "image";
  }
  if (type === "BOOLEAN" || type === "BOOL") {
    return "switch";
  }
  if (type === "INT") {
    return "int";
  }
  if (type === "FLOAT" || type === "NUMBER") {
    return "float";
  }
  /* 解析出候选清单的 COMBO → 渲染真正的 <select>（SelectMenu）。
   *  没有候选（ComfyUI 不可达 / 无法枚举）时回落到普通文本控件，
   *  表单永远不至于打不开。 */
  if (type === "COMBO") {
    if (Array.isArray(e.options) && e.options.length > 0) {
      return "select";
    }
    return "text";
  }
  if (type === "STRING") {
    if (e.multiline === true) {
      return "textarea";
    }
    /* 当前值很长，是「这是提示词框」的强信号 ——
     * 即使服务端的名字启发式没认出来也照样判对。 */
    if (typeof e.defaultValue === "string" && e.defaultValue.length > 40) {
      return "textarea";
    }
    return "text";
  }
  if (type === "*") {
    if (e.multiline === true) {
      return "textarea";
    }
    /* 当前值很长，是「这是提示词框」的强信号。 */
    if (typeof e.defaultValue === "string" && e.defaultValue.length > 40) {
      return "textarea";
    }
    const inferred = inferControlFromName(e);
    if (inferred) {
      return inferred;
    }
    return "text";
  }
  /* 已声明但未在白名单里的类型（自定义节点的 `AUDIO` / `VIDEO` / 厂商私有
   *  枚举…）：只要控件位带着标量就仍以文本可编辑，避免整行退化成「只接受
   *  连线」的哑端口 —— 那是「用户勾了却改不了」的观感来源。 */
  if (typeof e.defaultValue === "string" || typeof e.defaultValue === "number") {
    return "text";
  }
  /* 彻底无法定类型的 pin（既不是标量，也没有上传语义）→ 走连线。 */
  return "link";
}

/** 按众所周知的 ComfyUI widget 名给出合理的数值上下界。 */
export function numericBounds(e: WorkflowIOEntry): {
  decimalPlaces: number;
  max: number;
  min: number;
  step: number;
} {
  const name = `${e.name} ${e.label ?? ""}`.toLowerCase();
  const isFloat = upperToken(e.type) === "FLOAT";
  if (/seed|noise_seed/.test(name)) {
    return { min: 0, max: 4_294_967_295, step: 1, decimalPlaces: 0 };
  }
  if (name.includes("steps")) {
    return { min: 1, max: 200, step: 1, decimalPlaces: 0 };
  }
  if (/^cfg|cfg$|guidance/.test(name)) {
    return { min: 0, max: 30, step: 0.5, decimalPlaces: 1 };
  }
  if (/denoise|strength|weight|scale|ratio/.test(name)) {
    return { min: 0, max: 2, step: 0.05, decimalPlaces: 2 };
  }
  if (/width|height|size|resolution/.test(name)) {
    return { min: 64, max: 4096, step: 64, decimalPlaces: 0 };
  }
  if (/batch|count|frames|length/.test(name)) {
    return { min: 1, max: 512, step: 1, decimalPlaces: 0 };
  }
  return isFloat
    ? { min: 0, max: 1000, step: 0.1, decimalPlaces: 2 }
    : { min: 0, max: 1_000_000, step: 1, decimalPlaces: 0 };
}

/** 派生拷贝上可能带 `ioKey`（类型未声明），运行期收窄后再读。 */
