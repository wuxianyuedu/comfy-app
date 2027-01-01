#!/usr/bin/env node
/**
 * 重副作用 `GET` 端点的闸门覆盖 —— 硬闸，无基线、无豁免清单。
 *
 * 背景：写端点那两道闸（`check-write-origin-gate.cjs` / `check-write-rate-limit.cjs`）
 * 都按 **HTTP 方法**归类，只保护 POST/PUT/DELETE/PATCH。而「查询类接口」并不等于
 * 无副作用：有若干 `GET` 会拉起子进程扫 AST（`/api/custom-nodes`）、spawn `cnb status`
 * 等最多 30s（`/api/feedback/publish`）、对整棵 `src-tauri/` 做内容指纹扫描
 * （`/api/update-check`）、以及拿已存的 API Key 对配置的上游发外联（`/api/llm/models`
 * 与 `/api/llm/ollama-start`）。
 *
 * 这一族端点的失效形态比写端点更隐蔽：浏览器用 `<img src>` / 导航链接 /
 * `fetch(url, { mode: "no-cors" })` 打的 GET **可以不带 `Origin`**，于是写端点那套
 * 「无 Origin = 本机工具」的判据在这里恒为放行；同网段的直连请求同样绕得过浏览器
 * 那一层的行为。代价与影响也不是「只读接口」该有的量级。
 *
 * 所以本判据把「凡重副作用的 GET 必须挂 `~/server/lib/read-side-effect-guard` 的闸」
 * 机器化：判据口径与写端点那两条同形（硬闸、全量扫、毫秒级、无豁免）。
 *
 * 「重副作用」的识别面是**有限枚举的调用形状**（不是启发式语义分析）：
 * 路由文件或它委托的同目录模块里出现下列任一调用 —— 起子进程（`spawn` /
 * `spawnCapture` / `spawnManaged` / `execFile`）、对外发请求（`safeFetch`）、
 * 全仓扫描（`diffGroup` / `scanGroup`）、探查（`probeCnbCli`）、
 * 自定义节点探测（`runDiscover` / `runDiscoverStreaming`）。
 * 新增一类重副作用时把那个形状加进 `HEAVY_CALL_RE`（一行改动，别写成扫描器）。
 *
 * 用法：
 *   node scripts/gates/check-read-side-effect-guard.cjs   # 全量扫描（每次提交都跑）
 */
const fs = require("node:fs");
const path = require("node:path");
const { gateFail, gatePass } = require("../ci/ci-log.mjs");
/* 去注释走模块图那份唯一实现（`scripts/gates/scan/module-graph.mjs`）—— 判据这一层
 * 不另抄一份（同族判据 `check-dead-exports` 也用它；规范 §12.18）。 */
const { stripComments } = require("./scan/module-graph.mjs");

const ROOT = path.resolve(__dirname, "../..");
const API_DIR = path.join(ROOT, "src", "app", "api");

/** GET 的导出形态：函数导出 / 再导出 / const 导出（与写端点那条判据同形）。 */
const GET_EXPORT_RES = [
  /export\s+(?:async\s+)?function\s+GET\s*\(/,
  /export\s*\{[^}]*\bGET\b[^}]*\}/,
  /export\s+const\s+(?:\{[^}]*\bGET\b[^}]*\}|GET)\s*=/,
];

/** 重副作用的调用形状（有限枚举，见文件头）。 */
const HEAVY_CALL_RE =
  /\b(?:spawn|spawnCapture|spawnManaged|execFile|execFileSync|safeFetch|diffGroup|scanGroup|probeCnbCli|runDiscover|runDiscoverStreaming)\s*\(|from\s+"node:child_process"/;

/** 两种合法形态：合成出口，或只判跨站那一半（限流另有闸时）。 */
const HELPERS = ["rejectUnguardedSideEffectRead(", "rejectCrossSiteRead("];

/** @param {string} dir @param {string[]} [out] @returns {string[]} */
function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    /* 扫描面目录不存在（判据自测的临时仓库 / 冷检出）：没有可扫的东西。 */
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
function hasGetExport(src) {
  return GET_EXPORT_RES.some((re) => re.test(src));
}

/**
 * 路由 + 它委托的同目录模块里的代码面（同源判据只认同目录，与写端点那条一致）。
 * @param {string} file
 * @param {string} src
 */
function codeFace(file, src) {
  let face = stripComments(src);
  for (const m of src.matchAll(/import\s[^;]*?from\s+"(?<spec>\.{1,2}\/[^"]+)"/g)) {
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
      face += `\n${stripComments(fs.readFileSync(candidate, "utf8"))}`;
      break;
    }
  }
  return face;
}

const routes = walk(API_DIR);
const violations = [];
let heavyCount = 0;
for (const file of routes) {
  const src = fs.readFileSync(file, "utf8");
  if (!hasGetExport(src)) {
    continue;
  }
  /* 先剥注释：注释里提到 `spawn(` 这类字样不算站点（判据说明、示例都会写到它）。 */
  const face = codeFace(file, src);
  if (!HEAVY_CALL_RE.test(face)) {
    continue;
  }
  heavyCount += 1;
  if (HELPERS.some((h) => face.includes(h))) {
    continue;
  }
  violations.push(`${path.relative(ROOT, file)}（GET 有重副作用但未过读端点闸）`);
}

if (violations.length) {
  gateFail("重副作用 GET 闸门覆盖", violations, {
    detail: `缺闸的重副作用 GET ${violations.length} 个`,
    hint:
      "判据是硬闸（无基线、无豁免）：带重副作用的 GET 路由必须调用\n" +
      '`rejectUnguardedSideEffectRead(request, "<端点名>", <预算>)`\n' +
      "（~/server/lib/read-side-effect-guard），放在鉴权之后、成本发生之前。\n" +
      "那道闸同时判跨站（Origin + Sec-Fetch-Site，无 Origin 的 `<img>` / 导航也拒）\n" +
      "与非回环访问，并按端点限流；预算按「这个端点有多贵 / 前端会不会连发」写死并注释。",
  });
  process.exit(1);
}
gatePass(
  "重副作用 GET 闸门覆盖",
  `扫描 ${routes.length} 份 route.ts，重副作用 GET ${heavyCount} 个全部过闸`,
);
