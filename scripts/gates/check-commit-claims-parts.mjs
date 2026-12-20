import process from "node:process";

/**
 * 一条「可机械核对的声明」。
 *
 * @typedef {object} Claim
 * @property {"section" | "path" | "count"} kind
 * @property {string} raw 触发它的原句（报错时把它贴回去，人看得见是哪一句）
 * @property {string} target 被点名的对象（章节号 / 路径 / 门禁标签）
 * @property {boolean} [expectAbsent] `section` 专用：`不出现` 那类**反向**断言
 * @property {number} [count] `count` 专用：声明里写的那个读数
 */

/**
 * 一条声明的核对结果。
 *
 * @typedef {object} AuditRow
 * @property {Claim} claim
 * @property {"holds" | "contradicted" | "unverifiable"} verdict
 * @property {string} detail
 */

/**
 * 一次提交的核对结果。
 *
 * @typedef {object} Audit
 * @property {string} commit
 * @property {string} subject
 * @property {AuditRow[]} rows
 */

/* ── 输出 ────────────────────────────────────────────────────────────── */

/**
 * 打印一次提交的核对结果。
 *
 * @param {Audit} audit
 * @param {boolean} jsonOut
 */
export function printAudit(audit, jsonOut) {
  if (jsonOut) {
    return;
  }
  const short = audit.commit.slice(0, 8);
  if (audit.rows.length === 0) {
    process.stdout.write(`[commit-claims] ${short} 没有可机械核对的声明\n`);
    return;
  }
  process.stdout.write(`[commit-claims] ${short} ${audit.subject}\n`);
  for (const r of audit.rows) {
    const mark = r.verdict === "holds" ? "✔" : r.verdict === "contradicted" ? "✘" : "?";
    process.stdout.write(`  ${mark} ${r.detail}\n`);
  }
}
