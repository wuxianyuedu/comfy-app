#!/usr/bin/env node
// @ts-nocheck -- 判据执行者（供 .githooks/pre-commit 与 CI 调用）
/**
 * 写端点限流覆盖（安全收口族子项）—— 硬闸。
 *
 * 背景：滑动窗口限流（`~/server/api/middleware/rate-limit` 的 `checkRateLimit`）
 * 此前只在 6 条 REST 路由与 3 个 tRPC 写过程上挂着，其余写端点既没有统一挂载，
 * 也没有任何地方登记「为什么可以不挂」—— 于是「有没有闸」这件事在仓库里查不出
 * 答案，新增写端点漏挂也不会红。本判据把它机器化：
 *
 *   凡带写方法（POST/PUT/DELETE/PATCH）的 REST 路由，必须调用
 *   `~/server/lib/rest-rate-limit` 的 `rejectOverRateLimit()`（或直接
 *   `checkRateLimit()`），或把入口段委托给同目录共享模块且该模块挂了闸；
 *   确实不该挂的，必须在 `scripts/gates/.write-rate-limit-exempt.json` 里登记
 *   一条带理由的豁免（理由下限同 `@ts-nocheck` 台账：占位说法不算理由）。
 *
 * 双向对账：清单外新增未挂 ⇒ 红；台账里有而源码已经挂了闸 / 文件已不再是写路由
 * ⇒ 也红（豁免留着不撤，这张表就开始说假话）。
 *
 * 用法：
 *   node scripts/gates/check-write-rate-limit.cjs        # 全量扫描（每次提交都跑）
 *   node scripts/gates/check-write-rate-limit.cjs --staged # 只判本次暂存的写路由
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { gateFail, gatePass } = require("../ci/ci-log.mjs");

const ROOT = path.resolve(__dirname, "../..");
const API_DIR = path.join(ROOT, "src", "app", "api");
const EXEMPT_FILE = path.join(__dirname, ".write-rate-limit-exempt.json");
const WRITE_METHOD_RE = /export\s+(?:async\s+)?function\s+(?:POST|PUT|DELETE|PATCH)\s*\(/;
/* 两种合法形态：REST 薄出口，或直接用那只纯函数桶。 */
const HELPERS = ["rejectUnguardedWrite(", "rejectOverRateLimit(", "checkRateLimit("];
/** 豁免理由的下限（与 `check-ts-nocheck-ledger` 的 `MIN_REASON_CHARS` 同档）。 */
const MIN_REASON_CHARS = 12;
/** 一眼就是占位的说法，长度够也不放行。 */
const PLACEHOLDER_REASONS = ["历史遗留", "待补", "TODO", "暂时", "略"];

function isCovered(source) {
  return HELPERS.some((helper) => source.includes(helper));
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    /* 扫描面目录不存在（门禁自测的临时仓库 / 冷检出）：没有可扫的东西。 */
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(p, out);
    } else if (e.name === "route.ts") {
      out.push(p);
    }
  }
  return out;
}

/** 委托形态：路由把入口段交给同目录共享模块，而那段里挂了闸。 */
function delegateCovered(file, src) {
  for (const m of src.matchAll(/import\s[^;]*?from\s+"(?<spec>\.{1,2}\/[^"]+)"/g)) {
    const base = path.resolve(path.dirname(file), m.groups?.spec ?? "");
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mts`,
      path.join(base, "index.ts"),
    ]) {
      if (!candidate.startsWith(API_DIR) || !fs.existsSync(candidate)) {
        continue;
      }
      if (isCovered(fs.readFileSync(candidate, "utf8"))) {
        return true;
      }
    }
  }
  return false;
}

function readExemptions() {
  try {
    const parsed = JSON.parse(fs.readFileSync(EXEMPT_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    /* 台账不存在 / 读不动：按「没有豁免」判 —— 漏挂仍然会被拦，不会被静默放行。 */
    return [];
  }
}

/** `--staged`：只判本次暂存面里的 route.ts（与同源闸同一档口径的收窄形态）。 */
function stagedRoutes() {
  try {
    const out = execFileSync(
      "git",
      ["-c", "core.quotePath=false", "diff", "--cached", "--name-only", "--diff-filter=ACMR"],
      {
        cwd: ROOT,
        encoding: "utf8",
      },
    );
    return new Set(
      out
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== ""),
    );
  } catch {
    return null;
  }
}

const exemptions = readExemptions();
const exemptByPath = new Map();
const exemptProblems = [];
for (const item of exemptions) {
  const rel = typeof item?.path === "string" ? item.path : "";
  const why = typeof item?.why === "string" ? (item?.why.trim() ?? "") : "";
  if (rel === "") {
    exemptProblems.push("豁免条目缺 path（台账必须指到具体 route.ts）");
    continue;
  }
  if (exemptByPath.has(rel)) {
    exemptProblems.push(`${rel}：同一路径登记了多条豁免`);
    continue;
  }
  if (why.length < MIN_REASON_CHARS || PLACEHOLDER_REASONS.some((word) => why.includes(word))) {
    exemptProblems.push(`${rel}：豁免理由不足（需 ≥${MIN_REASON_CHARS} 字且不是占位说法）`);
    continue;
  }
  exemptByPath.set(rel, why);
}

const staged = process.argv.includes("--staged") ? stagedRoutes() : null;
const violations = [];
const staleExemptions = [];
let writeRoutes = 0;

for (const file of walk(API_DIR)) {
  const rel = path.relative(ROOT, file).split(path.sep).join("/");
  if (staged !== null && !staged.has(rel)) {
    continue;
  }
  const src = fs.readFileSync(file, "utf8");
  if (!WRITE_METHOD_RE.test(src)) {
    if (exemptByPath.has(rel)) {
      staleExemptions.push(`${rel}：已不是写路由，豁免该撤`);
    }
    continue;
  }
  writeRoutes += 1;
  if (isCovered(src) || delegateCovered(file, src)) {
    if (exemptByPath.has(rel)) {
      staleExemptions.push(`${rel}：源码已挂限流，豁免该撤`);
    }
    continue;
  }
  if (!exemptByPath.has(rel)) {
    violations.push(`${rel}（含写方法但未挂限流，也没有登记豁免）`);
  }
}

/* 台账里指到不存在路径的条目同样说假话。 */
for (const rel of exemptByPath.keys()) {
  if (!fs.existsSync(path.join(ROOT, rel))) {
    staleExemptions.push(`${rel}：文件已不在，豁免该撤`);
  }
}

const problems = [...exemptProblems, ...staleExemptions, ...violations];
if (problems.length) {
  gateFail("写端点限流覆盖", problems, {
    detail: `缺限流的写路由 ${violations.length} 个 · 台账问题 ${exemptProblems.length + staleExemptions.length} 条`,
    hint:
      "判据是硬闸：带 POST/PUT/DELETE/PATCH 的路由必须调用\n" +
      '`rejectOverRateLimit(request, "<端点名>", <预算>)`（~/server/lib/rest-rate-limit），\n' +
      "放在同源闸之后；预算按「这个端点有多贵 / 前端会不会连发」写死并在注释里说清。\n" +
      "确实不该挂的，去 scripts/gates/.write-rate-limit-exempt.json 登记一条带理由的豁免。",
  });
  process.exit(1);
}
gatePass(
  "写端点限流覆盖",
  `扫描 ${staged === null ? walk(API_DIR).length : staged.size} 份 route.ts，写端点 ${writeRoutes} 个全部挂限流（豁免登记 ${exemptByPath.size} 条）`,
);
