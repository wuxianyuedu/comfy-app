/**
 * check-exemption-expiry.mjs —— 挂账条目必须带到期，过期即红（规范 §19.2 第 3 条 / §19.3）。
 *
 * 判什么：
 * - 逐条检查 react-doctor 挂账块：必须有 `expiresOn`（YYYY-MM-DD），且未过期。
 * - 过期 / 缺少到期 / 日期格式错 ⇒ 退 1，点名规则、到期日与来源分片。
 * - 输出总数 / 缺到期数 / 已过期数，便于复算。
 *
 * 只读，不改文件。日期按本地日历日比较（YYYY-MM-DD 字符串比较即可）。
 */
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { reactDoctorLedgerOverridesPart as part1 } from "../lib/oxlint-react-doctor-ledger-p1.mjs";
import { reactDoctorLedgerOverridesPart as part2 } from "../lib/oxlint-react-doctor-ledger-p2.mjs";
import { reactDoctorLedgerOverridesPart as part3 } from "../lib/oxlint-react-doctor-ledger-p3.mjs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SOURCES = [
  { file: "scripts/lib/oxlint-react-doctor-ledger-p1.mjs", blocks: part1 },
  { file: "scripts/lib/oxlint-react-doctor-ledger-p2.mjs", blocks: part2 },
  { file: "scripts/lib/oxlint-react-doctor-ledger-p3.mjs", blocks: part3 },
];

/** @param {string} iso */
function isValidDate(iso) {
  if (!DATE_RE.test(iso)) {
    return false;
  }
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) {
    return false;
  }
  return new Date(t).toISOString().slice(0, 10) === iso;
}

/** @param {Date} now */
function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function collectExpiryFindings(now = new Date()) {
  const today = todayIso(now);
  /** @type {Array<{rule:string,file:string,expiresOn:string|undefined,reason:string}>} */
  const bad = [];
  let total = 0;
  let expired = 0;
  let missing = 0;

  for (const source of SOURCES) {
    for (const block of source.blocks) {
      total += 1;
      const rule = Object.keys(block.rules)[0] ?? "(unknown)";
      const expiresOn = typeof block.expiresOn === "string" ? block.expiresOn : undefined;
      if (!expiresOn) {
        missing += 1;
        bad.push({ rule, file: source.file, expiresOn, reason: "缺少 expiresOn（到期日）" });
        continue;
      }
      if (!isValidDate(expiresOn)) {
        missing += 1;
        bad.push({
          rule,
          file: source.file,
          expiresOn,
          reason: `expiresOn 格式无效：${expiresOn}`,
        });
        continue;
      }
      if (expiresOn < today) {
        expired += 1;
        bad.push({
          rule,
          file: source.file,
          expiresOn,
          reason: `已过期（expiresOn=${expiresOn}，今天=${today}）`,
        });
      }
    }
  }

  return { total, expired, missing, bad, today };
}

function main() {
  const r = collectExpiryFindings(new Date());
  console.log(
    `[exemption-expiry] react-doctor 挂账总数 ${r.total}，缺到期 ${r.missing}，已过期 ${r.expired}（今天 ${r.today}）`,
  );
  if (r.bad.length > 0) {
    console.error("[exemption-expiry] ✗ 挂账到期检查未通过：");
    for (const item of r.bad.slice(0, 30)) {
      console.error(`  · ${item.file} :: ${item.rule} :: ${item.reason}`);
    }
    if (r.bad.length > 30) {
      console.error(`  …其余 ${r.bad.length - 30} 条省略`);
    }
    console.error(
      "  修法：清掉过期挂账（删对应条目/修代码），或在同一张单下明确续期并更新 expiresOn。",
    );
    process.exitCode = 1;
    return;
  }
  console.log("[exemption-expiry] ✓ 挂账到期检查通过。");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
