/**
 * 逐界面设计审计 · 渲染态层 —— **axe 读数**（ISSUE #6134 / #6168）。
 *
 * 单独成文件的理由：`screen-render.mjs` 已接近基础设施层的 900 行硬闸（§12.6 R5），
 * 把 axe 的取数与归属查询搬出来，主入口只留编排。
 *
 * 判据是 axe 的（WCAG 2.x A/AA，含 2.2 的 `target-size` 与带比值的 `color-contrast`）；
 * 本模块只负责跑它、把命中归属查出来，并按本仓口径压成候选（不重判规则）。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */
import AxeBuilder from "@axe-core/playwright";

import * as derive from "./screen-render-derive.mjs";
import * as probes from "./screen-render-probes.mjs";

/**
 * 跑哪些 axe 规则：WCAG 2.x A/AA（含 2.2 的 `target-size`）+ best-practice。
 */
export const AXE_TAGS = ["best-practice", "wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * axe 的原始结果压成候选（每条带命中元素、原文与归属）。
 *
 * @param {Awaited<ReturnType<AxeBuilder["analyze"]>>} results `AxeBuilder.analyze()` 的结果
 * @param {string} theme
 * @param {Map<string, string>} regions 命中 target → 归属
 * @returns {import("./screen-render-derive.mjs").Candidate[]}
 */
function axeCandidates(results, theme, regions) {
  /** @type {import("./screen-render-derive.mjs").Candidate[]} */
  const out = [];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  for (const violation of results.violations ?? []) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    for (const node of violation.nodes ?? []) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      const target = (node.target ?? []).join(" ");
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      const message = String(node.any?.[0]?.message ?? node.all?.[0]?.message ?? "")
        .replaceAll(/<[^>]+>/gu, " ")
        .replaceAll(/\s+/gu, " ")
        .trim();
      out.push({
        contrast: derive.parseContrast(message),
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        help: String(violation.help ?? ""),
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        html: String(node.html ?? "").slice(0, 160),
        impact: String(violation.impact ?? ""),
        key: `${String(violation.id)}|${target}`,
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        level: derive.axeLevelOf(String(violation.id ?? ""), message),
        path: target,
        reason: message.slice(0, 240),
        region: regions.get(target) ?? "unknown",
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        rule: `axe:${String(violation.id ?? "")}`,
        themes: [theme],
      });
    }
  }
  return out;
}

/**
 * 跑 axe，并把每条命中的归属查出来。
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} theme
 * @returns {Promise<import("./screen-render-derive.mjs").Candidate[]>}
 */
export async function runAxe(page, theme) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const targets = [];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  for (const violation of results.violations ?? []) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    for (const node of violation.nodes ?? []) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      if ((node.target ?? []).every((part) => typeof part === "string")) {
        targets.push(node.target.join(" "));
      }
    }
  }
  const described = await page.evaluate(probes.describeTargets, targets);
  /** @type {Map<string, string>} */
  const regions = new Map();
  targets.forEach((target, index) => {
    regions.set(target, described[index]?.region ?? "unknown");
  });
  return axeCandidates(results, theme, regions);
}
