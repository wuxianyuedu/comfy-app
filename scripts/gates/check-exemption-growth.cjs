#!/usr/bin/env node
/**
 * check-exemption-growth.cjs —— 「豁免净增 > 0 时，提交信息里必须有单号与到期/清零批次」（规范 §19 第 3 条）。
 *
 * ## 它判什么
 *
 * 「豁免」指会让判据闭嘴的标记（族表在 `scripts/ship/ship-diff-facts.mjs` 的 `EXEMPTION_FAMILIES`，
 * 两处消费一份实现）：oxlint-disable 指令、`@ts-nocheck`、`it.skip` 一类的跳过 / 待办调用、
 * `catch-ignore` 与 `coverage-exempt` 两种标记。
 *   · 读 `git diff --cached -U0`：本次暂存的新增行与删除行里，各类标记的 **净增 = 新增 − 删除**；
 *   · 净增 **≤ 0** ⇒ 放行（删豁免、或只移动不算增长）；
 *   · 净增 **> 0** ⇒ 提交信息必须同时带单号（`#N` / `对应单：N` / `单号 N` / `ISSUE #N`）
 *     和到期声明（`到期：YYYY-MM-DD` / `清零批次：<批次>` / `expires: YYYY-MM-DD`）；
 *     若新增的豁免行自身已带到期字段（`expiresOn`/`expires`/`到期` + 日期），也视为声明了到期。
 *     缺单号或缺到期 ⇒ 退 1，并把哪一族涨了多少念出来。
 * 存量不判（只看本次 diff 的差）；判的是「净增有没有被一张单子接住且有期限」。
 *
 * ## 为什么在 prepare-commit-msg 而不是 pre-commit
 *
 * pre-commit 看不到**本次**的提交信息（实测 `COMMIT_EDITMSG` 那时还是上一条）；prepare-commit-msg
 * 收到 `$1`（消息文件）与 `$2`（source）—— 与 `check-merge-parents.mjs` / `check-pending-merge-loss.mjs`
 * 同一条理由。source 为 `commit`（--amend）/ `merge` / `squash` 时跳过：amend 不新增提交、
 * 合并消息不是作者写的判断。
 *
 * 用法（钩子调用）：node scripts/gates/check-exemption-growth.cjs <消息文件> [source]
 * 退出码：0 放行；1 净增无单号/无到期；2 输入面取不到（不构成结论，按未通过处理）。
 */
const { scriptArgs } = require("../lib/cli.mjs");
const { runCommand } = require("../lib/proc.mjs");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");

// （到期日期格式由 hasExpiryDeclaration / addedExemptionLinesContainExpiry 内联判定）

/**
 * 提交信息里是否声明了到期/清零批次。
 * @param {string} message
 */
function hasExpiryDeclaration(message) {
  const s = String(message);
  if (/(?:到期|清零批次|expires?)\s*[:：]\s*\S+/i.test(s)) {
    return true;
  }
  return false;
}

/**
 * 新增的豁免行自身是否带了到期字段（expiresOn/expires/到期 + 日期）。
 * @param {string} diffText
 */
function addedExemptionLinesContainExpiry(diffText) {
  const { EXEMPTION_FAMILIES } = require(path.join(ROOT, "scripts/ship/ship-diff-facts.mjs"));
  for (const raw of String(diffText).split(/\r?\n/)) {
    if (!raw.startsWith("+") || raw.startsWith("+++ ")) {
      continue;
    }
    const text = raw.slice(1);
    const hasExemption = EXEMPTION_FAMILIES.some(
      (/** @type {{re: RegExp}} */ f) => (text.match(f.re) ?? []).length > 0,
    );
    if (!hasExemption) {
      continue;
    }
    if (/(?:expiresOn|expires?|到期)\s*[:：]\s*["']?20\d{2}-\d{2}-\d{2}/i.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * @param {{ diffText: string, message: string }} input
 * @returns {{ ok: boolean, totalNet: number, grown: Array<{ name: string, plus: number, minus: number, net: number }>, reason: string }}
 */
function judgeExemptionGrowth({ diffText, message }) {
  // 懒加载共享件：单测可直接传 diffText，无需真的起 git。
  const { exemptionDelta, hasIssueRef } = require(
    path.join(ROOT, "scripts/ship/ship-diff-facts.mjs"),
  );
  const delta = exemptionDelta(diffText);
  /** @type {Array<{ name: string, plus: number, minus: number, net: number }>} */
  const rows = delta.rows ?? [];
  const grown = rows.filter((r) => r.net > 0);
  if (delta.totalNet <= 0) {
    return { ok: true, totalNet: delta.totalNet, grown, reason: "豁免净增 ≤ 0" };
  }
  if (!hasIssueRef(message)) {
    return {
      ok: false,
      totalNet: delta.totalNet,
      grown,
      reason: "豁免净增 > 0 而提交信息里没有单号",
    };
  }
  const hasExpiry = hasExpiryDeclaration(message) || addedExemptionLinesContainExpiry(diffText);
  if (!hasExpiry) {
    return {
      ok: false,
      totalNet: delta.totalNet,
      grown,
      reason: "豁免净增 > 0 且带单号，但缺少到期/清零批次声明",
    };
  }
  return {
    ok: true,
    totalNet: delta.totalNet,
    grown,
    reason: "豁免净增 > 0，提交信息带单号且带到期/清零批次",
  };
}

/** @param {string[]} [argv] @returns {number} */
function main(argv = scriptArgs()) {
  const msgFile = argv[0];
  const source = argv[1] ?? "";
  if (["commit", "merge", "squash"].includes(source)) {
    return 0;
  }
  const diffRes = runCommand("git", ["diff", "--cached", "--unified=0", "--no-color"], {
    cwd: ROOT,
    maxBuffer: 64 * 1024 * 1024,
    echo: false,
  });
  if (diffRes.status !== 0) {
    console.error("[exemption-growth] 取不到 `git diff --cached` ⇒ 不构成结论（按未通过处理）。");
    return 2;
  }
  const diffText = diffRes.stdout;
  let message = "";
  if (msgFile) {
    try {
      message = fs.readFileSync(msgFile, "utf8");
    } catch {
      message = "";
    }
  }
  const verdict = judgeExemptionGrowth({ diffText, message });
  if (verdict.ok) {
    if (verdict.totalNet > 0) {
      console.error(
        `[exemption-growth] ✓ 豁免净增 +${verdict.totalNet}，提交信息带单号且带到期/清零批次。`,
      );
    }
    return 0;
  }
  console.error(
    `[exemption-growth] ✗ 这次提交的豁免净增 +${verdict.totalNet}（新增 − 删除），未满足“单号 + 到期/清零批次”要求：${verdict.reason}`,
  );
  for (const r of verdict.grown) {
    console.error(`  · ${r.name}：+${r.plus} / −${r.minus}（净 +${r.net}）`);
  }
  console.error(
    "  出路：在提交信息里写清对应单号（如 `对应单：123` / `ISSUE 123`）并写明到期或清零批次" +
      "（如 `到期：2027-03-31` 或 `清零批次：2027-Q2`）；能用改代码解决的就别加豁免（规范 §19 第 3 条）。",
  );
  return 1;
}

module.exports = {
  main,
  judgeExemptionGrowth,
  hasExpiryDeclaration,
  addedExemptionLinesContainExpiry,
};

if (require.main === module) {
  process.exit(main());
}
