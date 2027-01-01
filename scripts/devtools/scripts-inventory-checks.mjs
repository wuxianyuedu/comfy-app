/**
 * scripts-inventory-checks.mjs —— 入口盘点的硬判据与规模趋势读数。
 *
 * 硬判据只拦两类：无引用/仅自身用例候选为零、独立工具登记指向的文件存在且写明理由；
 * 规模数（scriptFiles / scriptLines / gateFiles / packageScripts）只打趋势读数，不判红。
 */
import fs from "node:fs";
import path from "node:path";

export const TAG = "[scripts:inventory]";

/** @typedef {{path: string, why: string, status: string}} ProblemRow */
/** @typedef {{measured: Record<string, number>, trend: Record<string, number>, problems: Array<ProblemRow>, registryProblems: Array<string>}} InventoryView */
/** @typedef {{independent: Array<{path?: string, kind?: string, why?: string}>}} BaselineView */

/** 独立工具登记的硬判据：指向的文件必须存在、理由必须真写（> 6 字符）。
 * @param {string} root
 * @param {BaselineView} baseline
 * @returns {Array<string>} 每条一句问题；空数组 = 登记完整
 */
export function registryProblems(root, baseline) {
  const bad = [];
  for (const item of baseline.independent) {
    if (typeof item.path !== "string" || item.path === "") {
      bad.push("独立工具登记缺少 path");
      continue;
    }
    if (!fs.existsSync(path.join(root, item.path))) {
      bad.push(`独立工具登记指向不存在的文件：${item.path}`);
    }
    if (typeof item.why !== "string" || item.why.trim().length <= 6) {
      bad.push(`独立工具登记缺少理由：${item.path}`);
    }
  }
  return bad;
}

/** 规模相对快照的升降（趋势读数，不参与判红）。
 * @param {InventoryView} inv
 * @returns {string}
 */
export function trendSummary(inv) {
  const keys = ["scriptFiles", "scriptLines", "gateFiles", "packageScripts"];
  return keys
    .map((key) => {
      const now = inv.measured[key] ?? 0;
      const mark = inv.trend[key] ?? now;
      const delta = now - mark;
      return `${key} ${now}（快照 ${mark}，${delta >= 0 ? "+" : ""}${delta}）`;
    })
    .join(" · ");
}

/** 硬判据：无引用/仅自身用例候选为零 + 独立工具登记完整；规模数只打趋势读数，不判红。
 * @param {InventoryView} inv
 * @returns {number}
 */
export function checkInventory(inv) {
  const bad = [...inv.registryProblems];
  for (const r of inv.problems) {
    bad.push(`${r.path}：${r.why}`);
  }
  if (bad.length > 0) {
    console.error(`${TAG} 未过（${bad.length} 条）：`);
    for (const line of bad) {
      console.error(`  - ${line}`);
    }
    return 1;
  }
  console.log(`${TAG} 无引用/仅自身用例脚本 0 · 独立工具登记完整 ✓`);
  console.log(`${TAG} 规模趋势（仅读数，不判红）：${trendSummary(inv)}`);
  return 0;
}
