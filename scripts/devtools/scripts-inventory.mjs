#!/usr/bin/env node
/**
 * scripts-inventory.mjs —— scripts 全量入口调用图盘点与规模趋势读数。
 *
 * 它回答什么：每个 scripts/ 文件「谁在调它、属于哪条链、拖着哪些用例、最近改动日期」，
 * 以及全量规模（文件数 / 行数 / gates 数 / package.json 脚本数）相对登记快照的升降。
 * 它不删文件、不改判据；发现「既无真实调用者又未登记为独立工具」时由 --check 报红，
 * 让人逐条读代码确认后再删（盘点不是判决，判据只回答机械事实）。
 *
 * 硬判据（--check 只拦这两类）：
 *   · 无真实调用者 / 仅自身用例引用的脚本 = 0（独立工具必须逐条登记）；
 *   · 独立工具登记指向的文件存在且写明理由（> 6 字符）。
 * 规模数（scriptFiles / scriptLines / gateFiles / packageScripts）**只是趋势读数**：
 * 功能增长会自然抬高它们，不作为只降不增门槛（否则每个新增脚本的 PR 都要靠上调
 * 基线消红，形成与规则相反的固化动作）。
 *
 * 真实入口面（不抄第二份清单，全部现算）：
 *   package.json 的 scripts、.githooks/*、.cnb.yml、.github/workflows/*、tools/**，
 *   以及根级配置文件（vitest / oxlint / next / playwright 等）；
 *   tools/tools.registry.json 只按 dispatch 里的执行目标取引用，不把说明文字算调用。
 *
 * 用法：
 *   pnpm scripts:inventory                 # 摘要 + 无引用候选
 *   pnpm scripts:inventory --json          # 结构化读数
 *   pnpm scripts:inventory --report <路径>  # 落全量逐文件清单（可复查）
 *   pnpm scripts:inventory --check         # 无引用候选为零 + 独立工具登记完整 + 本次 diff 贡献（趋势读数）
 *   pnpm scripts:inventory --gates         # 只读：scripts/gates/ 文件数 / 字节 / JS 行数（19 章 §19.3 的复算入口）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  collectDiffContribution,
  formatDiffContribution,
  hasDiffChanges,
  resolveDiffBase,
} from "./scripts-inventory-diff.mjs";
import {
  checkInventory,
  registryProblems,
  TAG,
  trendSummary,
} from "./scripts-inventory-checks.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { gitText } from "../lib/git.mjs";
import { reportGatesVolume } from "./scripts-inventory-gates.mjs";

export {
  collectDiffContribution,
  formatDiffContribution,
  resolveDiffBase,
} from "./scripts-inventory-diff.mjs";
export { checkInventory, registryProblems, trendSummary } from "./scripts-inventory-checks.mjs";
const ROOT = path.resolve(import.meta.dirname, "..", "..");
const BASELINE_REL = "scripts/devtools/.scripts-inventory-baseline.json";
/** 路径与文件名 token：扩展名长的排前面，避免 .json 被 .js 截短。 */
const TOKEN = /[A-Za-z0-9_.@/\\-]+\.(?:json|mjs|cjs|mtsx|mts|tsx|ts|js|ps1|sh|py|md|zip|vrm)/g;

/** @typedef {{role: string, source: string, line: number}} CallerHit */
/** @typedef {{scripts: Array<string>, callers: Map<string, Array<CallerHit>>, entrySeeds: Set<string>, baseIndex: Map<string, Array<string>>}} Graph */
/** @typedef {{trend: Record<string, number>, independent: Array<{path: string, kind: string, why: string}>}} Baseline */
/** @typedef {{path: string, stage: string, status: string, why: string, lines: number, mtime: string, entrySources: Array<string>, callers: Array<string>, tests: Array<string>, docs: Array<string>}} Row */
/** @typedef {{measured: Record<string, number>, trend: Record<string, number>, problems: Array<Row>, registryProblems: Array<string>, rows: Array<Row>}} Inventory */
/** @typedef {{ref: string, sha: string}} DiffBase */
/** @typedef {{filesAdded: number, filesModified: number, filesDeleted: number, linesAdded: number, linesDeleted: number, netLines: number, gatesAdded: number, addedPaths: Array<string>}} DiffContribution */

/** 解析参数；拼错即退 2，不静默回落到全表。 @param {string[]} argv @returns {{json: boolean, check: boolean, report: string | null, gates: boolean, bad: Array<string>}} */
export function parseArgs(argv) {
  /** @type {{json: boolean, check: boolean, report: string | null, gates: boolean, bad: Array<string>}} */ const out = { json: false, check: false, report: null, gates: false, bad: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--json") {
      out.json = true;
    } else if (a === "--check") {
      out.check = true;
    } else if (a === "--report") {
      const p = argv[i + 1];
      if (!p || p.startsWith("--")) {
        out.bad.push("--report 缺路径");
      } else {
        out.report = p;
        i += 1;
      }
    } else if (a === "--gates") { out.gates = true; } else {
      out.bad.push(`未知参数 ${a}`);
    }
  }
  return out;
}

/** 取被跟踪文件；git 不可用即抛，不许拿空清单冒充「零脚本」。
 * @param {string} root
 * @returns {Array<string>}
 */
export function trackedFiles(root) {
  const { ok, out } = gitText(["-c", "core.quotePath=false", "ls-files"], { cwd: root });
  if (!ok) {
    throw new Error("git ls-files 失败");
  }
  return out.split(/\r?\n/).filter((s) => s !== "");
}

/** 读取基线（含规模趋势快照与独立工具登记）；格式不对直接抛（旧版 max 键不再认）。
 * @param {string} root
 * @returns {Baseline}
 */
export function readBaseline(root) {
  const raw = JSON.parse(fs.readFileSync(path.join(root, BASELINE_REL), "utf8"));
  if (
    typeof raw !== "object" ||
    raw === null ||
    typeof raw.trend !== "object" ||
    raw.trend === null ||
    !Array.isArray(raw.independent)
  ) {
    throw new Error("盘点基线格式不对（需要 trend 与 independent）");
  }
  return /** @type {Baseline} */ (raw);
}

/** 按路径判文件在盘点里的角色：doc / test / meta / entry / code。
 * @param {string} rel
 * @param {boolean} isRegistry
 * @returns {string}
 */
function roleOf(rel, isRegistry) {
  if (isRegistry) {
    return "entry";
  }
  if (
    rel === "scripts/gates/.gate-executor-ledger.json" ||
    rel === "scripts/gates/.on-demand-duties.json"
  ) {
    return "meta";
  }
  if (rel.startsWith("docs/") || rel.startsWith("changelog.d/") || rel.endsWith(".md")) {
    return "doc";
  }
  if (rel.startsWith("tests/") || rel.startsWith("e2e/") || rel.includes(".test.")) {
    return "test";
  }
  if (
    rel === "package.json" ||
    rel === ".cnb.yml" ||
    rel === ".cnb.yaml" ||
    rel.startsWith(".githooks/") ||
    rel.startsWith(".github/workflows/") ||
    rel.startsWith("tools/") ||
    !rel.includes("/")
  ) {
    return "entry";
  }
  return "code";
}

/** 阶段归属：从 scripts/ 子目录推导，供清单的人读列使用。
 * @param {string} rel
 * @returns {string}
 */
function stageOf(rel) {
  const sub = rel.split("/")[1] ?? "";
  /** @type {Record<string, string>} */
  const map = {
    ci: "CI 链",
    gates: "本地 / 平台门禁",
    ship: "交付链",
    "affected-tests": "受影响用例链",
    devtools: "开发工具",
    launcher: "启动链路",
    "launcher-core": "启动链路",
    lib: "脚本公共运行时",
    db: "数据库运维",
    docs: "文档工具",
    build: "构建与打包",
    freshness: "新鲜度账",
    renderer: "渲染与冒烟",
    agent: "外部代理钩子",
    doctor: "环境体检",
  };
  return map[sub] ?? (rel.includes("/") ? "其他子域" : "顶层入口");
}

/** 注释行不产生调用边；只跳过整行注释，不误伤字符串里的路径。
 * @param {string} line
 * @returns {boolean}
 */
function isCommentLine(line) {
  const s = line.trim();
  return s.startsWith("#") || s.startsWith("//") || s.startsWith("*") || s.startsWith("/*");
}

/** 从一行里抽出所有指向 scripts/ 文件的 token（全路径或 basename）。
 * @param {string} line
 * @param {Set<string>} fullSet
 * @param {Map<string, Array<string>>} baseIndex
 * @returns {Array<string>}
 */
function resolveTokens(line, fullSet, baseIndex) {
  /** @type {Set<string>} */
  const found = new Set();
  for (const m of line.matchAll(TOKEN)) {
    const tok = m[0].replaceAll("\\", "/");
    if (fullSet.has(tok)) {
      found.add(tok);
    }
    const base = tok.slice(tok.lastIndexOf("/") + 1);
    for (const s of baseIndex.get(base) ?? []) {
      found.add(s);
    }
  }
  return [...found];
}

/** tools.registry.json 只认 dispatch 目标，说明文字里的路径不算调用。
 * @param {string} text
 * @param {Set<string>} fullSet
 * @param {Map<string, Array<string>>} baseIndex
 * @returns {Array<string>}
 */
function registryTargets(text, fullSet, baseIndex) {
  /** @type {Set<string>} */
  const out = new Set();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [...out];
  }
  const tools = Array.isArray(data?.tools) ? data.tools : [];
  for (const t of tools) {
    const dispatch = t?.dispatch;
    if (typeof dispatch !== "object" || dispatch === null) {
      continue;
    }
    for (const value of Object.values(dispatch)) {
      if (typeof value !== "string") {
        continue;
      }
      for (const s of resolveTokens(value, fullSet, baseIndex)) {
        out.add(s);
      }
    }
  }
  return [...out];
}

/**
 * 构建调用图：callers[目标] = 调用来源列表；entrySeeds = 真实入口直接点名的脚本。
 * 保守口径：任何非文档 / 非用例 / 非台账的被跟踪文件都算潜在调用者，
 * 宁可少报「无引用」，也不能把活的脚本误判成死代码。
 * @param {string} root
 * @param {Array<string>} tracked
 * @returns {Graph}
 */
export function buildGraph(root, tracked) {
  const scripts = tracked.filter(
    (p) => p.startsWith("scripts/") && fs.existsSync(path.join(root, p)),
  );
  const fullSet = new Set(scripts);
  /** @type {Map<string, Array<string>>} */
  const baseIndex = new Map();
  for (const s of scripts) {
    const b = s.slice(s.lastIndexOf("/") + 1);
    const list = baseIndex.get(b) ?? [];
    list.push(s);
    baseIndex.set(b, list);
  }
  /** @type {Map<string, Array<CallerHit>>} */
  const callers = new Map();
  const entrySeeds = new Set();
  for (const p of tracked) {
    if (!fs.existsSync(path.join(root, p))) {
      continue;
    }
    let text;
    try {
      text = fs.readFileSync(path.join(root, p), "utf8");
    } catch {
      continue;
    }
    const isRegistry = p === "tools/tools.registry.json";
    const role = roleOf(p, isRegistry);
    if (role === "doc" || role === "meta") {
      continue;
    }
    /** @param {string} target @param {string} source @param {number} line */
    const add = (target, source, line) => {
      const key = `${role}:${source}:${line}`;
      const list = callers.get(target) ?? [];
      if (!list.some((x) => `${x.role}:${x.source}:${x.line}` === key)) {
        list.push({ role, source, line });
        callers.set(target, list);
      }
      if (role === "entry") {
        entrySeeds.add(target);
      }
    };
    if (isRegistry) {
      for (const t of registryTargets(text, fullSet, baseIndex)) {
        add(t, p, 0);
      }
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (role === "code" && isCommentLine(line)) {
        continue;
      }
      for (const t of resolveTokens(line, fullSet, baseIndex)) {
        if (t !== p) {
          add(t, p, i + 1);
        }
      }
    }
  }
  return { scripts, callers, entrySeeds, baseIndex };
}

/** 从真实入口沿调用边做传递闭包；测试与文档不算生产调用者。
 * @param {Graph} graph
 * @returns {Set<string>}
 */
export function reachableFrom(graph) {
  /** @type {Map<string, Array<string>>} */
  const rev = new Map();
  for (const [target, list] of graph.callers) {
    for (const c of list) {
      if (c.role !== "code" && c.role !== "entry") {
        continue;
      }
      const arr = rev.get(c.source) ?? [];
      arr.push(target);
      rev.set(c.source, arr);
    }
  }
  const seen = new Set(graph.entrySeeds);
  const queue = [...seen];
  while (queue.length > 0) {
    const cur = queue.pop();
    if (cur === undefined) {
      break;
    }
    for (const nxt of rev.get(cur) ?? []) {
      if (!seen.has(nxt)) {
        seen.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return seen;
}

/** 生成逐文件清单行与规模读数；独立工具白名单来自基线文件。
 * @param {string} root
 * @param {Baseline} baseline
 * @returns {Inventory}
 */
export function buildInventory(root, baseline) {
  const tracked = trackedFiles(root);
  const graph = buildGraph(root, tracked);
  const reachable = reachableFrom(graph);
  const independent = new Map(baseline.independent.map((x) => [x.path, x]));
  /** @param {string} rel */
  const linesOf = (rel) => fs.readFileSync(path.join(root, rel), "utf8").split(/\r?\n/).length;
  /** @type {Array<Row>} */
  const rows = [];
  for (const rel of graph.scripts) {
    const hits = graph.callers.get(rel) ?? [];
    const entry = hits.filter((h) => h.role === "entry");
    const code = hits.filter((h) => h.role === "code");
    const tests = hits.filter((h) => h.role === "test");
    const docs = hits.filter((h) => h.role === "doc");
    const reg = independent.get(rel);
    const companion =
      /\.(?:d\.mts|d\.ts)$/.test(rel) &&
      graph.scripts.includes(rel.replace(/\.d\.mts$/, ".mjs").replace(/\.d\.ts$/, ".js"));
    let status = "unreferenced";
    let why = "无真实调用者，也未登记为独立工具";
    if (reg) {
      status = "independent";
      why = reg.why;
    } else if (companion) {
      status = "companion";
      why = "同名实现文件的类型声明伴随件";
    } else if (entry.length > 0) {
      status = "entry";
      why = "真实入口直接点名";
    } else if (reachable.has(rel)) {
      status = "reachable";
      why = "从真实入口沿调用边可达";
    } else if (tests.length > 0) {
      status = "test-only";
      why = "仅被自身用例引用，无真实入口";
    }
    rows.push({
      path: rel,
      stage: stageOf(rel),
      status,
      why,
      lines: linesOf(rel),
      mtime: fs.statSync(path.join(root, rel)).mtime.toISOString().slice(0, 10),
      entrySources: entry.map((h) => h.source),
      callers: code.map((h) => `${h.source}:${h.line}`),
      tests: [...new Set(tests.map((h) => h.source))],
      docs: [...new Set(docs.map((h) => h.source))],
    });
  }
  rows.sort((a, b) => a.path.localeCompare(b.path));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  return {
    measured: {
      scriptFiles: rows.length,
      scriptLines: rows.reduce((n, r) => n + r.lines, 0),
      gateFiles: rows.filter((r) => r.path.startsWith("scripts/gates/")).length,
      packageScripts: Object.keys(pkg.scripts ?? {}).length,
    },
    trend: baseline.trend,
    problems: rows.filter((r) => r.status === "unreferenced" || r.status === "test-only"),
    registryProblems: registryProblems(root, baseline),
    rows,
  };
}

export function main(argv = scriptArgs()) {
  const args = parseArgs(argv);
  if (args.bad.length > 0) {
    console.error(`${TAG} ${args.bad.join("；")}`);
    return 2;
  }
  if (args.gates) {
    return reportGatesVolume(ROOT, args.json);
  }
  /** @type {Inventory} */
  let inv;
  try {
    inv = buildInventory(ROOT, readBaseline(ROOT));
  } catch (error) {
    console.error(`${TAG} 取不到事实：${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  /** @type {{base: DiffBase | null, diff: DiffContribution | null}} */
  let checkContext = { base: null, diff: null };
  if (args.check) {
    const base = resolveDiffBase(ROOT);
    const diff = base ? collectDiffContribution(ROOT, base.sha) : null;
    checkContext = { base, diff };
  }
  if (args.report) {
    const target = path.isAbsolute(args.report) ? args.report : path.join(ROOT, args.report);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(inv, null, 2)}\n`, "utf8");
    console.log(`${TAG} 全量清单已落盘：${target}`);
  }
  if (args.json) {
    const diffContribution =
      checkContext.diff && checkContext.base
        ? {
            base: checkContext.base.ref,
            baseSha: checkContext.base.sha,
            ...checkContext.diff,
          }
        : null;
    console.log(
      JSON.stringify(
        {
          measured: inv.measured,
          trend: inv.trend,
          problems: inv.problems,
          registryProblems: inv.registryProblems,
          diffContribution,
        },
        null,
        2,
      ),
    );
  } else if (!args.report) {
    console.log(`${TAG} 规模趋势（${trendSummary(inv)}）`);
    console.log(`${TAG} 无真实调用者（含仅自身用例）：${inv.problems.length} 份`);
    for (const r of inv.problems) {
      console.log(`  - ${r.path}（${r.status}）`);
    }
    for (const line of inv.registryProblems) {
      console.log(`  - ${line}`);
    }
    if (checkContext.base && checkContext.diff && hasDiffChanges(checkContext.diff)) {
      for (const line of formatDiffContribution(checkContext.diff, checkContext.base)) {
        console.log(line);
      }
    }
  }
  return args.check ? checkInventory(inv) : 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.join(ROOT, "scripts/devtools/scripts-inventory.mjs")
) {
  process.exit(main());
}
