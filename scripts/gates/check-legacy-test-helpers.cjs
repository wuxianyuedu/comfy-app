#!/usr/bin/env node
/**
 * `check-legacy-test-helpers.cjs` —— 旧测试夹具入口的引用**只减不增**（规范 11 章 §11.29）。
 *
 * ## 为什么有这一条
 *
 * `tests/harness` 统一脚手架落地后，存量用例仍然直接 import `tests/helpers/**` 的四份
 * 公共基建（内存库 / 渲染 / MSW server / 测试 router）—— 于是同一件事有两套入口，
 * 新用例照最近的邻居抄，双轨只会越铺越宽。「文档里写着优先从 harness 取」不是判据
 * （§13.5.12 那族：写成祈使句而没有执行者），这里把它变成计数棘轮：
 *
 *   · 逐份文件数「引用这四份旧入口的站点数」，与基线（HEAD / `--base`）比；
 *   · 任一文件计数变大，或新文件带着引用进来 ⇒ 退 1 并点名 `文件:行`；
 *   · 挪行、格式化、删存量不误报（计数同向只减）。
 *
 * 迁移一个文件就是在减这笔账：把 import 换成 `tests/harness`，这一格自然归零。
 *
 * ## 判什么对象
 *
 * 四份有 harness 等价入口的公共基建（对照表见 docs/guides/TESTING.md 的「旧入口 → harness」）：
 * `tests/helpers/test-db`、`tests/helpers/render-with-providers`、`tests/helpers/trpc-msw`、
 * `tests/helpers/test-trpc`。专项夹具（`gate-repo` / `wire-mock-boundary` 等）不在里面
 * —— 它们与 harness 职责不重叠，继续留在原处（§11.29 的三条边界）。
 *
 * 豁免面：`tests/harness/**`（它就是包这四份的实现）与这四份与它们的同目录实现文件；
 * `tests/helpers/**` 下的测试文件不豁免，同样要按引用只减不增判。
 *
 * ## 三种跑法（退码 0 绿 / 1 红 / 2 没跑起来）
 *
 *   `--staged`  钩子档：比暂存索引与 HEAD；
 *   `--base <ref>` 平台重档：比 `<ref>...HEAD` 的基线树与 HEAD（干净快照没有暂存区）；
 *   `--report`  只读盘点存量（恒退 0，给迁移排期当读数）；
 *   无参        自己取基线（`resolveBaseRef`），取不到退 2。
 *
 * 只认静态字符串字面量的 import / 动态 import / require；注释与字符串内容先被掩码，
 * 夹具字符串里写的路径不会被误判。判据不动 `src/**` 的运行时源码，只数测试面的入口引用。
 */
const fs = require("node:fs");
const path = require("node:path");
const { resolveBaseRef } = require("../lib/changed-scope.mjs");
const { runGit } = require("../lib/git.mjs");
const { hasFlag, scriptArgs } = require("../lib/cli.mjs");

const ROOT = process.cwd();
const TAG = "[legacy-test-helpers]";

/** 有 harness 等价入口的四份旧基建（仓库相对、去扩展名的尾段）。 */
const LEGACY_MODULES = [
  "tests/helpers/test-db",
  "tests/helpers/render-with-providers",
  "tests/helpers/trpc-msw",
  "tests/helpers/test-trpc",
];

/** 豁免面：harness 自己（它就是包这四份的实现）与旧基建目录下的实现文件；测试文件不豁免。 */
const EXEMPT_PREFIXES = ["tests/harness/"];
const LEGACY_IMPL_PREFIX = "tests/helpers/";
const TEST_FILE_RE = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;

/** 引用计数只算测试面（含 src 下的伙伴测试文件）。 */
const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/;

/**
 * 把注释与字符串内容挖成等长空格（保留偏移）：只在真代码里认 `from` / `import(` /
 * `require(`，再由调用点从原文里读那一个字面量。
 * @param {string} src
 * @returns {string}
 */
function maskNonCode(src) {
  const out = src.split("");
  let i = 0;
  let mode = "code";
  let quote = "";
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (mode === "line") {
      if (ch === "\n") {
        mode = "code";
      } else {
        out[i] = " ";
      }
      i += 1;
      continue;
    }
    if (mode === "block") {
      if (ch === "*" && next === "/") {
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
        mode = "code";
      } else {
        if (ch !== "\n") {
          out[i] = " ";
        }
        i += 1;
      }
      continue;
    }
    if (mode === "quote") {
      if (ch === "\\") {
        out[i] = " ";
        if (i + 1 < src.length) {
          out[i + 1] = " ";
        }
        i += 2;
        continue;
      }
      if (ch === quote) {
        out[i] = " ";
        i += 1;
        mode = "code";
        quote = "";
        continue;
      }
      if (ch !== "\n") {
        out[i] = " ";
      }
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      mode = "line";
      continue;
    }
    if (ch === "/" && next === "*") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      mode = "block";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      out[i] = " ";
      i += 1;
      mode = "quote";
      quote = ch;
      continue;
    }
    i += 1;
  }
  return out.join("");
}

/**
 * 从 `offset` 起读一个静态字符串字面量（跳过空白与开引号）。
 * @param {string} src
 * @param {number} offset
 * @returns {string | null}
 */
function readStringLiteral(src, offset) {
  let i = offset;
  while (i < src.length && /\s/.test(src.charAt(i))) {
    i += 1;
  }
  const quote = src[i];
  if (quote !== '"' && quote !== "'" && quote !== "`") {
    return null;
  }
  let out = "";
  for (i += 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      out += src[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (ch === quote) {
      return out;
    }
    out += ch;
  }
  return null;
}

/** @param {string} spec @returns {string} */
function normalizeSpec(spec) {
  return spec
    .replaceAll("\\", "/")
    .replace(/\.(?:[cm]?[jt]sx?)$/, "")
    .replace(/\/index$/, "");
}

/**
 * 说明符 → 仓库相对模块路径（相对导入）；非相对导入返回 null。
 * @param {string} spec
 * @param {string} fileRel
 * @returns {string | null}
 */
function resolveLocalModule(spec, fileRel) {
  const normalized = normalizeSpec(spec);
  if (!normalized.startsWith(".")) {
    return null;
  }
  return path.posix.normalize(path.posix.join(path.posix.dirname(fileRel), normalized));
}

/**
 * 说明符 → 命中的旧入口（仓库相对尾段）；不是旧入口返回 null。
 * @param {string} spec
 * @param {string} fileRel
 * @returns {string | null}
 */
function legacyModuleOf(spec, fileRel) {
  const resolved = resolveLocalModule(spec, fileRel);
  if (resolved === null) {
    return null;
  }
  return LEGACY_MODULES.find((m) => resolved === m || resolved.endsWith(`/${m}`)) ?? null;
}

/**
 * 列一份源码里的相对导入站点（行号 + 解析后的仓库相对模块路径）。
 * @param {string} source
 * @param {string} fileRel
 * @returns {Array<{line: number, resolved: string}>}
 */
function localRefsInSource(source, fileRel) {
  const masked = maskNonCode(source);
  /* `\bfrom\b` 后面**不能**跟 `\s+`：掩码把字符串挖成空格后，`\s+` 会把那一整段一起
   * 吃掉，读字面量时定位就落到被掩码的空格之后（读回 null）。由 `readStringLiteral()`
   * 自己跳空白。 */
  const patterns = [/\bfrom\b/g, /\bimport\s*\(/g, /\brequire\s*\(/g];
  const sites = [];
  for (const re of patterns) {
    re.lastIndex = 0;
    let match = re.exec(masked);
    while (match !== null) {
      const spec = readStringLiteral(source, match.index + match[0].length);
      if (spec !== null) {
        const resolved = resolveLocalModule(spec, fileRel);
        if (resolved !== null) {
          const line = source.slice(0, match.index).split(/\r?\n/).length;
          sites.push({ line, resolved });
        }
      }
      match = re.exec(masked);
    }
  }
  return sites;
}

/**
 * 列一份源码里引用旧入口的站点（行号 + 命中的模块）。
 * @param {string} source
 * @param {string} fileRel
 * @returns {Array<{line: number, module: string}>}
 */
function legacyRefsInSource(source, fileRel) {
  return localRefsInSource(source, fileRel).flatMap((site) => {
    const legacy = LEGACY_MODULES.find(
      (m) => site.resolved === m || site.resolved.endsWith(`/${m}`),
    );
    return legacy === undefined ? [] : [{ line: site.line, module: legacy }];
  });
}

/**
 * 列一份源码里引用 `tests/harness` 的站点（含其子路径）。
 * @param {string} source
 * @param {string} fileRel
 * @returns {Array<{line: number, module: string}>}
 */
function harnessRefsInSource(source, fileRel) {
  return localRefsInSource(source, fileRel)
    .filter(
      (site) => site.resolved === "tests/harness" || site.resolved.startsWith("tests/harness/"),
    )
    .map((site) => ({ line: site.line, module: "tests/harness" }));
}

/**
 * @param {Array<string>} args
 * @param {string} [input]
 * @returns {{ok: boolean, stdout: string, stderr: string}}
 */
function git(args, input) {
  const res = runGit(args, {
    cwd: ROOT,
    timeoutMs: 30_000,
    echo: false,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    ...(input === undefined ? {} : { input }),
  });
  return {
    ok: res.status === 0,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
  };
}

/** @param {string} rel @returns {boolean} */
function isExempt(rel) {
  if (EXEMPT_PREFIXES.some((prefix) => rel.startsWith(prefix))) {
    return true;
  }
  return rel.startsWith(LEGACY_IMPL_PREFIX) && !TEST_FILE_RE.test(rel);
}

/** @param {string} rel @returns {boolean} */
function isCandidate(rel) {
  if (isExempt(rel)) {
    return false;
  }
  if (!SOURCE_EXT_RE.test(rel)) {
    return false;
  }
  return rel.startsWith("tests/") || rel.startsWith("src/");
}

/** @param {string} rel @returns {string | null} 暂存索引里的内容（`--staged` 档）。 */
function readIndexFile(rel) {
  const res = git(["show", `:${rel}`]);
  return res.ok ? res.stdout : null;
}

/** @param {string} rel @returns {string} HEAD 里的内容（不存在时为空串）。 */
function readHeadFile(rel) {
  const res = git(["show", `HEAD:${rel}`]);
  return res.ok ? res.stdout : "";
}

/**
 * @param {string} stdout
 * @returns {Array<{baselineRel: string, rel: string}>}
 */
function parseChanges(stdout) {
  /** @type {Array<{baselineRel: string, rel: string}>} */
  const changes = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (line.trim() === "") {
      continue;
    }
    const parts = line.split("\t");
    const status = parts[0] ?? "";
    if (status.startsWith("R")) {
      const oldRel = parts[1] ?? "";
      const newRel = parts[2] ?? "";
      if (isCandidate(newRel)) {
        changes.push({ baselineRel: oldRel, rel: newRel });
      }
    } else {
      const rel = parts[1] ?? "";
      if (isCandidate(rel)) {
        changes.push({ baselineRel: rel, rel });
      }
    }
  }
  return changes;
}

/**
 * @param {Array<string>} diffArgs
 * @returns {Array<{baselineRel: string, rel: string}> | null}
 */
function changesFromDiff(diffArgs) {
  const res = git(diffArgs);
  return res.ok ? parseChanges(res.stdout) : null;
}

/** 解析 `git diff --cached --name-status -M` 的 A/M/R 行。 */
function stagedChanges() {
  return changesFromDiff([
    "-c",
    "core.quotePath=false",
    "diff",
    "--cached",
    "--name-status",
    "-M",
    "--diff-filter=AMR",
  ]);
}

/**
 * @param {Array<{baselineRel: string, rel: string}>} changes
 * @param {(rel: string) => string | null} readBaseline
 * @param {(rel: string) => string | null} readAfter
 * @param {(line: string) => void} log
 * @returns {number}
 */
function compareChanges(changes, readBaseline, readAfter, log) {
  const problems = [];
  for (const { baselineRel, rel } of changes) {
    const afterSource = readAfter(rel);
    if (afterSource === null) {
      log(`${TAG} 读不到待判文件：${rel}`);
      return 2;
    }
    const baselineSource = readBaseline(baselineRel) ?? "";
    const before = legacyRefsInSource(baselineSource, baselineRel).length;
    const after = legacyRefsInSource(afterSource, rel);
    if (after.length > before) {
      const first = after[0];
      problems.push(
        `${rel}:${first?.line ?? 1} 引用旧测试基建（原 ${before} 处 → 现 ${after.length} 处）：${after
          .map((s) => s.module)
          .join("、")}`,
      );
    }
  }
  if (problems.length > 0) {
    log(`${TAG} ✗ 旧测试基建入口的引用只许减不许增（规范 11 章 §11.29）：`);
    for (const problem of problems) {
      log(`  ${problem}`);
    }
    log(
      "修法：改从 `tests/harness` 取（createTestDb / createCaller / createTempRepo / renderFeature / " +
        "createFeatureServer / createTestQueryClient / setupTrpcServer / createTestTRPC），" +
        "对照表见 docs/guides/TESTING.md 的「旧入口 → harness」。",
    );
    return 1;
  }
  log(`${TAG} ✓ 没有新增旧测试基建引用（${changes.length} 份改动文件）`);
  return 0;
}

/** @param {(line: string) => void} log @returns {number} */
function runStagedCheck(log) {
  const changes = stagedChanges();
  if (changes === null) {
    log(`${TAG} 读不到暂存清单（git diff --cached 失败）`);
    return 2;
  }
  return compareChanges(changes, readHeadFile, readIndexFile, log);
}

/**
 * @param {string} ref
 * @param {(line: string) => void} log
 * @param {string} [dots]
 * @returns {number}
 */
function runBaseCheck(ref, log, dots = "...") {
  const baseRef = ref.trim();
  if (baseRef === "") {
    log(`${TAG} --base 要一条基线（用法：--base <ref>）—— 拿不到基线就没有判决面`);
    return 2;
  }
  const changes = changesFromDiff([
    "-c",
    "core.quotePath=false",
    "diff",
    "--name-status",
    "-M",
    "--diff-filter=AMR",
    `${baseRef}${dots}HEAD`,
  ]);
  if (changes === null) {
    log(`${TAG} 读不到 ${baseRef}${dots}HEAD 的改动清单（git diff 失败）`);
    return 2;
  }
  /** @param {string} rel @returns {string | null} */
  const readBaseline = (rel) => {
    const res = git(["show", `${baseRef}:${rel}`]);
    return res.ok ? res.stdout : null;
  };
  return compareChanges(changes, readBaseline, readHeadFile, log);
}

/** @param {(line: string) => void} log @returns {number} */
function runReport(log) {
  const listed = git(["-c", "core.quotePath=false", "ls-files", "--", "*.ts", "*.tsx"]);
  if (!listed.ok) {
    log(`${TAG} 读不到文件清单（git ls-files 失败）`);
    return 2;
  }
  const totals = new Map();
  let files = 0;
  let sites = 0;
  let harnessFiles = 0;
  let harnessSites = 0;
  for (const rel of listed.stdout.split(/\r?\n/)) {
    if (rel === "" || !isCandidate(rel)) {
      continue;
    }
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      continue;
    }
    const source = fs.readFileSync(abs, "utf8");
    const harness = harnessRefsInSource(source, rel);
    if (harness.length > 0) {
      harnessFiles += 1;
      harnessSites += harness.length;
    }
    const found = legacyRefsInSource(source, rel);
    if (found.length === 0) {
      continue;
    }
    files += 1;
    sites += found.length;
    for (const site of found) {
      totals.set(site.module, (totals.get(site.module) ?? 0) + 1);
    }
  }
  log(
    `${TAG} 存量读数：旧测试基建引用 ${sites} 处 / ${files} 份文件；` +
      `harness 采用量 ${harnessSites} 处 / ${harnessFiles} 份文件（只读趋势，不判红）`,
  );
  for (const [legacy, count] of [...totals].sort((a, b) => b[1] - a[1])) {
    log(`  ${String(count).padStart(4)}  ${legacy}`);
  }
  return 0;
}

/**
 * @param {Array<string>} argv
 * @param {(line: string) => void} [log]
 * @returns {number}
 */
function main(argv, log = console.log) {
  if (!git(["rev-parse", "--is-inside-work-tree"]).ok) {
    log(`${TAG} 不在 git 检出内，无法读取改动面`);
    return 2;
  }
  if (hasFlag(argv, "--report")) {
    return runReport(log);
  }
  if (hasFlag(argv, "--staged")) {
    return runStagedCheck(log);
  }
  const baseIdx = argv.indexOf("--base");
  if (baseIdx !== -1) {
    return runBaseCheck(argv[baseIdx + 1] ?? "", log);
  }
  const base = resolveBaseRef({ cwd: ROOT });
  if (!base.ok) {
    log(`${TAG} 取不到基线（${base.reason}）—— 用法：--staged | --base <ref> | --report`);
    return 2;
  }
  return runBaseCheck(base.ref, log, base.dots);
}

if (require.main === module) {
  process.exitCode = main(scriptArgs());
}
module.exports = {
  harnessRefsInSource,
  LEGACY_MODULES,
  legacyModuleOf,
  legacyRefsInSource,
  main,
  maskNonCode,
};
