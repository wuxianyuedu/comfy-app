/**
 * 角色立绘质量检查（ISSUE #5009 反馈）：对已生成的立绘做**确定性**质量打分，
 * 找出需要重新生成的失败图（纯色 / 空白 / 低分辨率 / 文件异常）。
 *
 * 打分是规则化的（0~100，越低越差），不依赖外部模型：
 *   - PNG 解码失败               → 0 分（文件损坏或不是 PNG）
 *   - 画面亮度方差极低           → 疑似纯色 / 空白图（重扣）
 *   - 采样色彩过于单一           → 疑似失败图
 *   - 分辨率过低 / 文件过小      → 生成参数异常
 *
 * PNG 解码是纯 JS 实现（node:zlib 解压 + 逐行反滤波），只为质量指标服务：
 * 不引原生图像依赖。只支持 8bit 非隔行的 RGB / RGBA / 灰度（ComfyUI 产物
 * 都是这一档），其余形态返回 null，由调用方按「无法细看、按文件大小判」兜底。
 */

import "server-only";

import { clampInt } from "~/lib/clamp";
import { decodePng } from "~/lib/media/png-decode";

/* PNG 解码收敛在 ~/lib/media/png-decode，供 Next server 与 MCP 纯 Node 宿主共用；
 * 这里保留同形再导出，立绘质量检查的既有调用方无需改动。 */
export { decodePng, type DecodedPng } from "~/lib/media/png-decode";

export type PortraitQualityMetrics = {
  /** 亮度标准差（0~127 量级，越低越「平」）。 */
  brightnessStddev: number;
  /** 采样像素里不同颜色的占比（0~1，越低越「平」）。 */
  colorRatio: number;
  fileSize: number;
  height: number;
  width: number;
};

export type PortraitQuality = {
  issues: Array<string>;
  metrics: PortraitQualityMetrics | null;
  score: number;
};

/** 分数低于这一档的立绘判为「有问题，需要重新生成」。 */
export const PORTRAIT_REGENERATE_THRESHOLD = 60;

/** 采样的像素上限（大图按步长抽样，解码后只扫一遍）。 */
const SAMPLE_TARGET = 200_000;

/** 对一份 PNG 文件字节打分。非 PNG / 解码失败 → score 0 + 对应 issue。 */
export function scorePortraitPng(file: Uint8Array): PortraitQuality {
  const decoded = decodePng(file);
  if (decoded === null) {
    return {
      issues: ["图片无法解码（不是 PNG、已损坏，或是不支持的像素格式）"],
      metrics: null,
      score: 0,
    };
  }
  const { width, height, channels, pixels } = decoded;
  const total = width * height;
  const stride = Math.max(1, Math.floor(total / SAMPLE_TARGET));
  let sampled = 0;
  let brightnessSum = 0;
  let brightnessSquareSum = 0;
  const colors = new Set<string>();
  for (let p = 0; p < total; p += stride) {
    const base = p * channels;
    const r = pixels[base] ?? 0;
    const g = channels >= 3 ? (pixels[base + 1] ?? 0) : r;
    const b = channels >= 3 ? (pixels[base + 2] ?? 0) : r;
    const brightness = (r + g + b) / 3;
    brightnessSum += brightness;
    brightnessSquareSum += brightness * brightness;
    colors.add(`${r},${g},${b}`);
    sampled += 1;
  }
  const mean = brightnessSum / sampled;
  const variance = Math.max(0, brightnessSquareSum / sampled - mean * mean);
  const stddev = Math.sqrt(variance);
  const colorRatio = colors.size / sampled;

  const metrics: PortraitQualityMetrics = {
    brightnessStddev: Math.round(stddev * 100) / 100,
    colorRatio: Math.round(colorRatio * 10_000) / 10_000,
    fileSize: file.length,
    height,
    width,
  };

  let score = 100;
  const issues: Array<string> = [];
  if (stddev < 6) {
    score -= 70;
    issues.push("画面亮度几乎无变化（疑似纯色 / 空白图）");
  } else if (stddev < 15) {
    score -= 30;
    issues.push("画面对比度极低");
  }
  if (colorRatio < 0.02) {
    score -= 25;
    issues.push("采样色彩过于单一（疑似失败图）");
  }
  if (width < 512 || height < 512) {
    score -= 20;
    issues.push(`分辨率过低（${width}×${height}）`);
  }
  if (file.length < 15_000) {
    score -= 20;
    issues.push("文件过小（疑似近乎空白的图）");
  }
  return { issues, metrics, score: clampInt(score, 0, 100) };
}

/** 一张立绘要不要按这次打分重新生成。 */
export function needsRegeneration(quality: PortraitQuality): boolean {
  return quality.score < PORTRAIT_REGENERATE_THRESHOLD;
}
