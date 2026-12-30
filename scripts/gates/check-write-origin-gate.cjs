#!/usr/bin/env node
/**
 * 写端点同源闸覆盖（硬闸，无基线、无豁免清单）。
 *
 * 背景：`multipart/form-data` POST 与带查询串的 DELETE 属于 CORS「简单请求」，
 * 不经 preflight，恶意网页可对本地服务盲发写请求；而 `requireRequestUser()`
 * 在本机单用户模式下恒回落演示用户放行 —— 鉴权层不构成边界，真实边界是同源。
 * 此前同源闸只在 schema/push 一处实现，没有沉淀为统一入口；本判据把
 * 「凡带写方法（POST/PUT/DELETE/PATCH）的 REST 路由必须过
 * `~/server/lib/same-origin` 的 `rejectCrossOriginWrite()`」机器化，防后续
 * 新增写端点漏挂。
 *
 * 用法：
 *   node scripts/gates/check-write-origin-gate.cjs   # 全量扫描（每次提交都跑）
 */
const fs = require("node:fs");
const path = require("node:path");
const { gateFail, gatePass } = require("../ci/ci-log.mjs");

const ROOT = path.resolve(__dirname, "../..");
const API_DIR = path.join(ROOT, "src", "app", "api");
/** 写方法名（HTTP 动词）；只认这四个写副作用方法。 */
const WRITE_NAME = "(?:POST|PUT|DELETE|PATCH)";
/** 可识别的“本文件导出了写方法”形态（函数导出 / 再导出 / const 导出）。 */
const WRITE_EXPORT_RES = [
  // 函数导出：`export async function POST(`
  new RegExp(`export\\s+(?:async\\s+)?function\\s+${WRITE_NAME}\\s*\\(`),
  // 再导出：`export { handler as POST }` / `export { POST }`
  new RegExp(`export\\s*\\{[^}]*\\b${WRITE_NAME}\\b[^}]*\\}`),
  // const 导出：`export const POST = ...` / `export const { GET, POST } = ...`
  new RegExp(`export\\s+const\\s+(?:\\{[^}]*\\b${WRITE_NAME}\\b[^}]*\\}|${WRITE_NAME}\\b)\\s*=`),
];
/** 出现了写方法字样但没认出导出形态时，用于“需人工确认”（避免静默漏扫）。 */
const WRITE_NAME_RE = new RegExp(`\\b${WRITE_NAME}\\b`);
const EXPORT_RE = /\bexport\b/;
/**
 * 两种合法形态：直接调同源闸，或调「同源 + 限流」的合成出口
 * （`~/server/lib/rest-write-guard` 的 `rejectUnguardedWrite` —— 它内部第一个
 * 判据就是同源闸，路由里只留一个分支，见该模块头注释）。
 */
const HELPERS = ["rejectCrossOriginWrite(", "rejectUnguardedWrite("];

/**
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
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

/** @param {string} src */
function hasWriteMethodExport(src) {
  return WRITE_EXPORT_RES.some((re) => re.test(src));
}

/** 有写方法字样且有 export，但没认出已知导出形态 → 需人工确认（不静默跳过）。
 * @param {string} src
 */
function needsManualConfirm(src) {
  if (hasWriteMethodExport(src)) {
    return false;
  }
  // 去掉注释后再找：有 export + 写方法字样，但形态不在已知集合里
  const stripped = src
    .replaceAll(/\/\*[^]*?\*\//g, "")
    .replaceAll(/(?<prefix>^|[^:])\/\/.*$/gm, "$<prefix>");
  return EXPORT_RE.test(stripped) && WRITE_NAME_RE.test(stripped);
}

/**
 * @param {string} file
 * @param {string} src
 */
function isDelegateCovered(file, src) {
  /* 委托形态：路由把入口段交给**同目录**共享模块，而那段入口里调用了同源闸 ——
   * 也算覆盖。只认同目录相对导入（./ 或 ../），并回读被委托模块的原文核实它真的
   * 调了闸（不是任何 import 都算数）；TS 省略扩展名的形态逐个试。 */
  return [...src.matchAll(/import\s[^;]*?from\s+"(?<spec>\.{1,2}\/[^"]+)"/g)].some((m) => {
    const base = path.resolve(path.dirname(file), m.groups?.["spec"] ?? "");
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
      if (HELPERS.some((h) => fs.readFileSync(candidate, "utf8").includes(h))) {
        return true;
      }
    }
    return false;
  });
}

const routes = walk(API_DIR);
const violations = [];
let writeCount = 0;
for (const file of routes) {
  const src = fs.readFileSync(file, "utf8");
  if (needsManualConfirm(src)) {
    violations.push(`${path.relative(ROOT, file)}（含写方法字样但导出形态未识别，需人工确认）`);
    continue;
  }
  if (!hasWriteMethodExport(src)) {
    continue;
  }
  writeCount += 1;
  if (HELPERS.some((h) => src.includes(h))) {
    continue;
  }
  if (!isDelegateCovered(file, src)) {
    violations.push(`${path.relative(ROOT, file)}（含写方法但未过同源闸）`);
  }
}

if (violations.length) {
  gateFail("写端点同源闸", violations, {
    detail: `写端点同源闸异常 ${violations.length} 个`,
    hint:
      "判据是硬闸（无基线、无豁免）：带 POST/PUT/DELETE/PATCH 的路由必须调用\n" +
      "`rejectCrossOriginWrite(request)`（~/server/lib/same-origin），放在鉴权之后。\n" +
      "跨站「简单请求」不经 preflight，鉴权在单用户模式下不构成边界。\n" +
      "若路由确实导出了写方法但写法特殊，请先把导出形态纳入判据再过闸，不要静默跳过。",
  });
  process.exit(1);
}
gatePass("写端点同源闸", `扫描 ${routes.length} 份 route.ts，含写方法 ${writeCount} 份，全部过闸`);
