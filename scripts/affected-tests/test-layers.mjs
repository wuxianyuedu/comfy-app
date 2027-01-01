/**
 * 测试分层（＃7913）：把仓库里的 vitest 用例按**成本与目的**分成三层。
 *
 *   · `gate`        —— `tests/` 下验证脚本 / 门禁 / CI / ship / 文档配置的用例
 *                      （按路径 + 文本里的 `scripts/**` 引用识别，不靠维护一张文件清单）；
 *   · `integration` —— tRPC router、临时 SQLite、文件系统、前端 tRPC 管线（`*.integration.test.*`、
 *                      `tests/integration/**`、`src/server/**`、`src/app/api/**` 等）；
 *   · `unit`        —— 其余纯函数 / hooks / 组件行为用例。
 *
 * 分类是**唯一一份**：`vitest.{unit,integration,gates,fast}.config.ts` 都从这里取项目文件，
 * `tests/test-layers.test.ts` 判「每个用例恰好落在一层」—— 不在各配置文件里再抄一份 glob。
 *
 * 只读仓库内 `.test.ts` / `.test.tsx`；点开头的目录跳过（并发探针 `.setup-cleanup-probe-*`
 * 由 vitest 自己收集，不靠这里枚举）。
 *
 * 三层之外还有 **e2e**（Playwright 的 `e2e/` 下 `.spec.ts`）：它不进 vitest 的三层，
 * 但**进 `test:budget` 的规模盘点**（§11.31）—— 枚举器是这里的 `collectE2eSpecs()`，
 * 与 `collectTestFiles()` 合用同一份遍历规则（点开头目录与 `node_modules` 跳过）。
 */
import fs from "node:fs";
import path from "node:path";

const TEST_FILE_RE = /\.test\.tsx?$/;

/** Playwright spec（e2e 层）的文件名形态 —— 与 `playwright.config.ts` 的 `testMatch` 同口径（那边只收 `.spec.ts`）。 */
const E2E_SPEC_RE = /\.spec\.ts$/;

/** `tests/` 下明确属于门禁/脚本族的目录（目录内整片都是脚本测试）。 */
const GATE_PATH_PREFIXES = [
  "tests/ship/",
  "tests/ci-github-mirror/",
  "tests/ci-toolchain/",
  "tests/affected-launch/",
  "tests/helpers/",
];

/**
 * 文件名前缀直接表明「这是脚本/门禁自测」的清单。
 * 只列**确定**的族；新族优先靠文本里的 `scripts/**` 引用自动落进 gate。
 */
const GATE_NAME_RE =
  /(?:^|\/)(?:check-|ci-|ship|affected-|gate-|base-check|premerge-|precommit-|oxlint-|eslint-|no-platform-|heavy-gates-|suspended-|fixed-|ratchet-|strip-|verify-|doc-|docs-|changelog-|issue-|script-|hook-|test-|vitest-|conditional-skip-|known-failed-|coverage-|patch-|changed-scope|branch-|commit-|ast-gates-|gate-executors-|gate-thresholds-|gate-flag-|gate-hint-|doc-check-|comment-)/;

/** `*-gate.test.ts` / `*-guard.test.ts` / `*-ratchet*.test.ts` 这类后缀。 */
const GATE_SUFFIX_RE = /(?:-gate|-guard|-ratchet)(?:[.-][^/]*)?\.test\.tsx?$/;

/** 用例文本里出现对脚本族的引用（import、路径拼接、execFile 起脚本）。 */
const GATE_CONTENT_RE =
  /(?:scripts\/(?:gates|ci|ship|affected-tests|base-check|docs|devtools)|\.\.\/scripts\/|["'`]scripts\/)/;

/** 集成层的目录前缀（真实 tRPC router / SQLite / 文件系统 / API 路由）。 */
const INTEGRATION_PATH_PREFIXES = [
  "tests/integration/",
  "src/server/",
  "src/app/api/",
  "src/lib/sqlite/",
  "src/lib/core/repository",
  "src/lib/db-",
];

/** 集成层的文件名后缀（`*.integration.test.ts(x)`）。 */
const INTEGRATION_NAME_RE = /\.integration\.test\.tsx?$/;

/**
 * @param {string} rel 仓库相对 POSIX 路径
 * @returns {boolean}
 */
export function isTestFile(rel) {
  return TEST_FILE_RE.test(rel);
}

/**
 * @param {string} rel
 * @param {string} text
 * @returns {boolean}
 */
export function isGateTest(rel, text) {
  if (!rel.startsWith("tests/")) {
    return false;
  }
  if (GATE_PATH_PREFIXES.some((prefix) => rel.startsWith(prefix))) {
    return true;
  }
  const name = rel.slice("tests/".length);
  return GATE_NAME_RE.test(name) || GATE_SUFFIX_RE.test(name) || GATE_CONTENT_RE.test(text);
}

/**
 * @param {string} rel
 * @returns {boolean}
 */
export function isIntegrationTest(rel) {
  if (INTEGRATION_NAME_RE.test(rel)) {
    return true;
  }
  return INTEGRATION_PATH_PREFIXES.some((prefix) => rel.startsWith(prefix));
}

/**
 * 把一个用例文件分到唯一一层。
 *
 * 顺序是 **gate → integration → unit**：`tests/` 下验证脚本的用例即使碰临时文件也归 gate，
 * 不因为 `mkdtemp` 被误读成集成；集成层只接业务侧的真实 DB / tRPC / API 用例。
 *
 * @param {string} rel 仓库相对 POSIX 路径
 * @param {string} text 用例原文
 * @returns {"gate" | "integration" | "unit" | null}
 */
export function classifyTestFile(rel, text) {
  if (!isTestFile(rel)) {
    return null;
  }
  if (isGateTest(rel, text)) {
    return "gate";
  }
  if (isIntegrationTest(rel)) {
    return "integration";
  }
  return "unit";
}

/**
 * 枚举 `src/` 与 `tests/` 下的用例文件（仓库相对 POSIX 路径，排序稳定）。
 *
 * @param {string} root 仓库根
 * @returns {string[]}
 */
export function collectTestFiles(root) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") {
          continue;
        }
        walk(abs);
      } else if (entry.isFile() && TEST_FILE_RE.test(entry.name)) {
        out.push(path.relative(root, abs).split(path.sep).join("/"));
      }
    }
  };
  for (const base of ["src", "tests"]) {
    walk(path.join(root, base));
  }
  return out.sort((a, b) => a.localeCompare(b));
}

/**
 * 是否为 e2e 层（Playwright spec）。判定只看路径：`e2e/` 下的 `.spec.ts`。
 * @param {string} rel 仓库相对 POSIX 路径
 * @returns {boolean}
 */
export function isE2eSpec(rel) {
  return rel.startsWith("e2e/") && E2E_SPEC_RE.test(rel);
}

/**
 * 枚举 `e2e/` 下的 Playwright spec（仓库相对 POSIX 路径，排序稳定）。
 *
 * 与 `collectTestFiles()` 同一套遍历规则（跳过点开头目录与 `node_modules`）——
 * `test:budget` 的规模盘点与无断言扫描都从这两处取文件全集，不各自再走一遍目录。
 *
 * @param {string} root 仓库根
 * @returns {string[]}
 */
export function collectE2eSpecs(root) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") {
          continue;
        }
        walk(abs);
      } else if (entry.isFile() && E2E_SPEC_RE.test(entry.name)) {
        const rel = path.relative(root, abs).split(path.sep).join("/");
        if (isE2eSpec(rel)) {
          out.push(rel);
        }
      }
    }
  };
  walk(path.join(root, "e2e"));
  return out.sort((a, b) => a.localeCompare(b));
}

/**
 * 读全文后按层分组。
 *
 * @param {string} root 仓库根
 * @returns {{unit: string[], integration: string[], gate: string[]}}
 */
export function classifyAll(root) {
  /** @type {{unit: string[], integration: string[], gate: string[]}} */
  const layers = { unit: [], integration: [], gate: [] };
  for (const rel of collectTestFiles(root)) {
    /** @type {string} */
    let text;
    try {
      text = fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
      text = "";
    }
    const layer = classifyTestFile(rel, text);
    if (layer) {
      layers[layer].push(rel);
    }
  }
  return layers;
}
