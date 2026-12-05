/**
 * 逐界面设计审计 —— **机器读数的事实层**（ISSUE #6085）。
 *
 * ## 它是什么
 *
 * 一屏的「机器读数」那一栏的**唯一出处**：离档间距、实心主按钮预算、调色板裸类、渐变文字。
 *
 * 数字**不是本文件算的** —— 它调既有判据的扫描函数（`check-visual-rhythm` 的 `scanCode`、
 * `check-design-slop` 的 `scanSlop`），登记表也取**同一份**文件（`.visual-rhythm.json` /
 * `.design-slop-baseline.json`）。本层**不重判任何一条规则**（§12.20「入口只编排，
 * 不发明第二套判定」）：规则怎么判由既有判据说了算，这里只按屏归并。
 *
 * 为什么单独一份（§12.6 R5 / §12.13）：入口 `screen-audit.cjs` 起初把探针、事实层与
 * 报告写在一起（1056 行），撞上基础设施层文件长度**硬闸**（超 900 行即阻断）。
 */

/**
 * 逐界面设计审计 —— 机器读数（既有判据的原值 + 同一份登记表）。
 */
const fs = require("node:fs");
const path = require("node:path");

const { stripComments } = require("../../tests/helpers/strip-comments.ts");
const { scanCode } = require("./check-visual-rhythm.cjs");
const { scanSlop } = require("./check-design-slop.cjs");

const ROOT = path.resolve(__dirname, "../..");

const VISUAL_RHYTHM_REGISTRY = path.join(__dirname, ".visual-rhythm.json");
const DESIGN_SLOP_BASELINE = path.join(__dirname, ".design-slop-baseline.json");

/**
 * 一屏的机器读数（数字全部来自既有判据的扫描函数与同一份登记表）。
 * @typedef {object} MachineFacts
 * @property {number} spacingSites 离档间距处数
 * @property {number} spacingUnregistered 未登记间距角色数
 * @property {number} ctaFiles 含实心主按钮的文件数
 * @property {number} ctaOverBudget 超主按钮预算的文件数
 * @property {number} paletteHits 调色板裸类处数
 * @property {number} paletteOverBaseline 超基线的文件数
 * @property {number} gradientText 渐变文字处数
 */

/**
 * @returns {{ roles: Record<string, string>, budgets: Record<string, { budget: number }> }}
 */
function readVisualRhythmRegistry() {
  try {
    const parsed = JSON.parse(fs.readFileSync(VISUAL_RHYTHM_REGISTRY, "utf8"));
    return {
      roles: parsed?.spacingRoles ?? {},
      budgets: parsed?.emphasisBudget ?? {},
    };
  } catch {
    return { roles: {}, budgets: {} };
  }
}

/**
 * @returns {Record<string, number>}
 */
function readDesignSlopBaseline() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DESIGN_SLOP_BASELINE, "utf8"));
    return parsed?.files ?? {};
  } catch {
    return {};
  }
}

/**
 * 一屏的机器读数 —— 数字来自既有判据的扫描函数，登记表也取自同一份文件。
 * @param {string[]} files
 * @returns {MachineFacts}
 */
function readMachineFacts(files) {
  const { roles, budgets } = readVisualRhythmRegistry();
  const baseline = readDesignSlopBaseline();
  let spacingSites = 0;
  let spacingUnregistered = 0;
  let ctaFiles = 0;
  let ctaOverBudget = 0;
  let paletteHits = 0;
  let paletteOverBaseline = 0;
  let gradientText = 0;

  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      continue;
    }
    const raw = fs.readFileSync(abs, "utf8");
    const code = stripComments(raw);
    const { spacing, cta } = scanCode(code);
    spacingSites += spacing.length;
    for (const site of spacing) {
      const value = site.token.slice(site.token.lastIndexOf("-") + 1);
      if (!Object.hasOwn(roles, value)) {
        spacingUnregistered += 1;
      }
    }
    if (cta > 0) {
      ctaFiles += 1;
      const budget = budgets[rel]?.budget ?? 1;
      if (cta > budget) {
        ctaOverBudget += 1;
      }
    }
    const slop = scanSlop(code);
    paletteHits += slop.palette.length;
    const registered = baseline[rel];
    if (slop.palette.length > 0 && (registered === undefined || slop.palette.length > registered)) {
      paletteOverBaseline += 1;
    }
    gradientText += slop.gradientText.length;
  }

  return {
    spacingSites,
    spacingUnregistered,
    ctaFiles,
    ctaOverBudget,
    paletteHits,
    paletteOverBaseline,
    gradientText,
  };
}

module.exports = {
  readMachineFacts,
};
