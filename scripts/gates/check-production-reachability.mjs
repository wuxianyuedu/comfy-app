#!/usr/bin/env node
/**
 * check-production-reachability.mjs — 「仅测试 / story 可达的生产模块」硬闸与读数。
 *
 * 从生产入口（Next 各入口 + CLI 入口）沿 import 图 DFS；`src/**` 里可达、且只被测试 / story
 * 引用的非测试模块必须登记在 `scripts/gates/.production-reachability-registry.json` 里
 * （删除 / 接上入口 / 显式登记三选一）。未经登记的新增即红。
 *
 * Next 入口包含 `instrumentation.ts`（服务端 register）与 `instrumentation-client.ts`
 * （Next 16 自己加载的客户端入口，不经 register，见 `next/dist/lib/require-instrumentation-client.js`）。
 *
 * 用法：
 *   node scripts/gates/check-production-reachability.mjs           # 硬闸（未登记候选即红）
 *   node scripts/gates/check-production-reachability.mjs --report  # 只读读数（恒退 0）
 * 退出码：0 通过 / 1 有未登记候选 / 2 判据没跑起来（模板串 import 解析不了 / 读不到清单）。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { parseImports, resolveLocal, stripComments } from "./scan/module-graph.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const REGISTRY_REL = "scripts/gates/.production-reachability-registry.json";
const NEXT_ENTRY_RE =
  /(?:^|\/)(?:page|route|layout|template|not-found|error|global-error|loading|default|instrumentation|instrumentation-client|opengraph-image|icon|sitemap|robots|manifest)\.(?:tsx?|jsx?)$/;
/** 运行时按字符串路径加载的模块（不是 import 边，但是生产入口）。 */
const DYNAMIC_ENTRY_RE = /^src\/server\/codefilm\/three-page-script\.tsx?$/;
const CLI_ROOTS = ["scripts", "tools", "e2e", ".storybook"];

const isTestOrStory = (/** @type {string} */ rel) => /\.(?:test|spec|stories)\.tsx?$/.test(rel);
const isSource = (/** @type {string} */ rel) =>
  /\.(?:[cm]?js|jsx|ts|tsx)$/.test(rel) && !rel.endsWith(".d.ts");

function walk(/** @type {string} */ dir, /** @type {string[]} */ out = []) {
  if (!fs.existsSync(dir)) {
    return out;
  }
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      walk(full, out);
    } else if (isSource(full)) {
      out.push(full);
    }
  }
  return out;
}

const relOf = (/** @type {string} */ root, /** @type {string} */ abs) =>
  path.relative(root, abs).replaceAll("\\", "/");

/**
 * @param {string} projectRoot
 * @returns {{candidates: string[], unresolved: string[]}}
 */
export function computeProductionReachability(projectRoot = ROOT) {
  const srcRoot = path.join(projectRoot, "src");
  const srcFiles = walk(srcRoot).map((f) => relOf(projectRoot, f));
  const cliFiles = CLI_ROOTS.flatMap((dir) =>
    walk(path.join(projectRoot, dir)).map((f) => relOf(projectRoot, f)),
  );
  const allFiles = [...new Set([...srcFiles, ...cliFiles])];
  /** @type {Map<string, Set<string>>} */
  const deps = new Map();
  /** @type {string[]} */
  const unresolved = [];
  for (const rel of allFiles) {
    const abs = path.join(projectRoot, rel);
    const src = stripComments(fs.readFileSync(abs, "utf8"));
    const set = new Set();
    for (const imp of parseImports(src)) {
      if (imp.unresolved) {
        if (rel.startsWith("src/")) {
          unresolved.push(`${rel}: ${imp.spec}`);
        }
        continue;
      }
      const target = resolveLocal(abs, imp.spec, srcRoot);
      if (target !== null) {
        set.add(relOf(projectRoot, target));
      }
    }
    deps.set(rel, set);
  }
  const reach = (/** @type {string[]} */ roots) => {
    const seen = new Set(roots);
    const queue = [...roots];
    while (queue.length > 0) {
      const current = queue.pop();
      if (current === undefined) {
        continue;
      }
      for (const next of deps.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return seen;
  };
  const prodRoots = srcFiles.filter(
    (f) =>
      !isTestOrStory(f) &&
      (NEXT_ENTRY_RE.test(f) ||
        DYNAMIC_ENTRY_RE.test(f) ||
        f === "src/instrumentation.ts" ||
        f === "src/middleware.ts" ||
        f === "src/proxy.ts"),
  );
  const cliRoots = cliFiles.filter((f) => !isTestOrStory(f));
  const prod = reach([...prodRoots, ...cliRoots]);
  const testReach = reach(allFiles.filter((f) => isTestOrStory(f)));
  const candidates = srcFiles
    .filter((f) => !isTestOrStory(f) && !prod.has(f) && testReach.has(f))
    .sort();
  return { candidates, unresolved };
}

/** @param {string[]} candidates @param {Map<string, string>} registry @returns {string[]} */
export function unregisteredCandidates(candidates, registry) {
  return candidates.filter((c) => !registry.has(c));
}

function readRegistry(projectRoot = ROOT) {
  const file = path.join(projectRoot, REGISTRY_REL);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    /** @type {Record<string, {reason?: unknown}>} */
    const entries =
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.entries !== null &&
      typeof parsed.entries === "object"
        ? parsed.entries
        : {};
    return new Map(
      Object.entries(entries).map(([p, meta]) => {
        return [p, typeof meta.reason === "string" ? meta.reason : ""];
      }),
    );
  } catch {
    return null;
  }
}

function main() {
  const reportOnly = process.argv.includes("--report");
  const { candidates, unresolved } = computeProductionReachability(ROOT);
  if (unresolved.length > 0) {
    console.error("[production-reachability] 模板串动态 import 解析不了，需人工确认：");
    for (const line of unresolved.slice(0, 20)) {
      console.error(`  · ${line}`);
    }
    process.exit(2);
  }
  if (reportOnly) {
    console.log(`[production-reachability] 仅测试 / story 可达的模块 ${candidates.length} 个：`);
    for (const c of candidates) {
      console.log(`  · ${c}`);
    }
    return;
  }
  const registry = readRegistry(ROOT);
  if (registry === null) {
    console.error(`[production-reachability] 读不到登记表 ${REGISTRY_REL} —— 判据没跑成。`);
    process.exit(2);
  }
  const unregistered = unregisteredCandidates(candidates, registry);
  if (unregistered.length > 0) {
    console.error(
      `[production-reachability] 未登记的「仅测试 / story 可达」生产模块 ${unregistered.length} 个：`,
    );
    for (const c of unregistered) {
      console.error(`  · ${c}`);
    }
    console.error(
      "出路：删除它（连同引用它的测试）/ 接到生产入口 / 在 scripts/gates/.production-reachability-registry.json 登记理由。",
    );
    process.exit(1);
  }
  console.log(
    `[ok] 仅测试 / story 可达的生产模块 ${candidates.length} 个，均已登记（无未登记新增）。`,
  );
}

const entryArg = process.argv.at(1);
if (entryArg !== undefined && path.resolve(entryArg) === import.meta.filename) {
  main();
}
