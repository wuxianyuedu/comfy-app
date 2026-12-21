// ── 测试模型 · 运行记录参数值的展示转换（纯函数）──────────────────────────
// 从 ModelTestRunHistory 拆出（文件行数约束）：参数值 / 参考图组的预览文本、
// 原生 IO 值转换与 A/B 对比用的相等判据。只读 ModelTestRun，无 React。

import { displayValue } from "~/lib/display-value";
import { clampText } from "~/lib/text-clamp";
import { isWorkshopInputType } from "~/lib/workshop/remote-model-adapter";

import type { ModelTestRun } from "./model-test-runs";

const VALUE_PREVIEW_MAX = 160;
export const CHAT_PARAMETER_KEYS = ["maxTokens", "systemPrompt", "temperature", "topP"] as const;

export function isChatParameterKey(key: string): key is (typeof CHAT_PARAMETER_KEYS)[number] {
  return (CHAT_PARAMETER_KEYS as ReadonlyArray<string>).includes(key);
}

/** 原生 IO 值可能是数字 / 布尔 / 数组；统一转成展示文本（对象走 JSON）。 */
function nativeValueText(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    const text: unknown = JSON.stringify(value);
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

export function parameterValue(run: ModelTestRun, key: string): string | undefined {
  /* seed 行显示实际使用的 seed（执行侧落库真实值，读不到则回落输入值，#6602）。 */
  if (key === "seed" && run.actualSeed !== undefined) {
    return run.actualSeed;
  }
  if (isChatParameterKey(key)) {
    const value = run.chatParameters?.[key];
    return value === undefined ? undefined : String(value);
  }
  if (run.nativeValues !== undefined && Object.hasOwn(run.nativeValues, key)) {
    return nativeValueText(run.nativeValues[key]);
  }
  return isWorkshopInputType(key) ? run.values[key] : undefined;
}

export function valueText(value: string | undefined): string {
  if (value === undefined || value === "") {
    return displayValue(value);
  }
  if (value.startsWith("data:")) {
    const rawKilobytes = value.length / 1024;
    return `[内嵌文件 · ${Math.ceil(rawKilobytes)} KB]`;
  }
  return clampText(value, { maxLength: VALUE_PREVIEW_MAX });
}

export function referenceValueText(images: Array<string> | undefined): string {
  if (images === undefined || images.length === 0) {
    return displayValue(images?.[0]);
  }
  return `${String(images.length)} 张 · ${valueText(images[0])}`;
}

/** 参考图组是字符串数组：逐项比即可，避免 JSON.stringify 把 data: 大图整串拼一遍。 */
export function sameReferenceImages(
  a: Array<string> | undefined,
  b: Array<string> | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (a === undefined || b === undefined || a.length !== b.length) {
    return false;
  }
  return a.every((image, index) => image === b[index]);
}
