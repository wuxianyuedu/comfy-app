/**
 * 逐界面设计审计 · 渲染态层 —— **媒体档编排**（ISSUE #6168）。
 *
 * 只做一件事：在已经切到 `forced-colors: active` / `prefers-reduced-motion: reduce`
 * 的页面里跑那两个页内探针，把原始读数交给派生函数，返回候选与读数统计。
 *
 * 单独成文件的理由是 `screen-render.mjs` 已接近基础设施层的 900 行硬闸（§12.6 R5）——
 * 编排与探针再搬进去会把那一刀顶穿。页内探针在 `screen-render-media-probes.mjs`，
 * 派生函数在 `screen-render-derive.mjs`。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */
import { deriveForcedColors, deriveReducedMotion } from "./screen-render-derive.mjs";
import { probeForcedColors, probeReducedMotion } from "./screen-render-media-probes.mjs";

/**
 * 高对比度档的读数统计。
 *
 * @typedef {object} ForcedColorsStats
 * @property {number} colorOnlyBlocks
 * @property {number} icons
 * @property {number} indistinguishable
 * @property {boolean} media
 * @property {number} text
 */

/**
 * 减少动效档的读数统计。
 *
 * @typedef {object} ReducedMotionStats
 * @property {number} animations
 * @property {number} declared
 * @property {boolean} media
 * @property {number} running
 * @property {Array<{ duration: number, kind: string, path: string, property: string, region: string }>} top
 * @property {number} transitions
 */

/**
 * 跑当前这一态的媒体读数。
 *
 * @param {import("@playwright/test").Page} page
 * @param {{ forcedColors: boolean, reducedMotion: boolean }} options 这一态要跑哪几档
 * @returns {Promise<{
 *   findings: import("./screen-render-derive.mjs").Candidate[],
 *   forcedColors: ForcedColorsStats | null,
 *   reducedMotion: ReducedMotionStats | null
 * }>}
 */
export async function probeMedia(page, options) {
  /** @type {import("./screen-render-derive.mjs").Candidate[]} */
  const findings = [];
  /** @type {ForcedColorsStats | null} */
  let forcedColors = null;
  /** @type {ReducedMotionStats | null} */
  let reducedMotion = null;
  if (options.forcedColors) {
    const shaped = deriveForcedColors(await page.evaluate(probeForcedColors));
    if (shaped) {
      forcedColors = shaped.stats;
      findings.push(...shaped.candidates);
    }
  }
  if (options.reducedMotion) {
    const shaped = deriveReducedMotion(await page.evaluate(probeReducedMotion));
    if (shaped) {
      reducedMotion = shaped.stats;
      findings.push(...shaped.candidates);
    }
  }
  return { findings, forcedColors, reducedMotion };
}
