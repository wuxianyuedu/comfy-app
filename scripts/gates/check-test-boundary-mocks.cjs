#!/usr/bin/env node
/**
 * check-test-boundary-mocks.cjs —— 测试只替外部边界，禁止新增业务模块 `vi.mock`（规范 §11.30）。
 * 允许外部边界（ALLOWED_BOUNDARY_PREFIXES 的基础设施适配器）；业务模块用参数注入/工厂/adapter 或
 * MSW + 真实 tRPC。判据按文件计数不增长：`--staged` 比 HEAD 与暂存索引；`--base <ref>` 平台重档
 * 比 `<ref>...HEAD` 的基线树与 HEAD；`--report` 只读存量趋势（恒退 0）；退 2 = 没跑成。
 * 只认静态字符串字面量的 `vi.mock` / `vi.doMock`，动态目标不猜；注释与字符串先被掩码。
 */
const fs = require("node:fs");
const path = require("node:path");
const { resolveBaseRef } = require("../lib/changed-scope.mjs");
const { scriptArgs } = require("../lib/cli.mjs");
const { writeStdout } = require("../lib/gate.mjs");
const { runCommand } = require("../lib/proc.mjs");

const ROOT = process.cwd();
const TAG = "[test-boundary-mocks]";
const TEST_FILE_RE = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;

/**
 * 允许被测试 mock 的基础设施边界（规范化仓库相对路径，去掉扩展名与 /index）。
 * 只列基础设施适配器：数据库、鉴权、日志、网络/传输、文件/OS 边界、ComfyUI HTTP/进程与 LLM HTTP。
 */
const ALLOWED_BOUNDARY_PREFIXES = [
  "src/server/db",
  "src/server/better-auth",
  "src/server/auth/",
  "src/lib/db",
  "src/lib/db/",
  "src/lib/db-schema-ready",
  "src/lib/sqlite/",
  "src/lib/core/logger",
  "src/lib/log/",
  "src/trpc/",
  "src/lib/comfyui/client",
  "src/lib/comfyui/enqueue",
  "src/lib/comfyui/raw",
  "src/lib/comfyui/probe",
  "src/lib/comfyui/lifecycle",
  "src/lib/comfyui/status",
  "src/lib/llm/server",
  "src/lib/media/size-preset-fs.server",
  "src/lib/browser-io",
  "src/lib/browser-storage",
  "src/lib/file-io",
  "src/lib/envfile",
  "src/lib/network/",
  "src/lib/process/",
  "src/lib/shell/",
  "src/lib/app-settings/",
  "src/components/studio/panels/ToastProvider",
];

/** @param {string} rel @returns {boolean} */
function isTestFile(rel) {
  return TEST_FILE_RE.test(rel);
}

/**
 * @param {string} src
 * @param {number} afterParen
 * @returns {string | null}
 */
function readStringLiteral(src, afterParen) {
  let i = afterParen;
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

/**
 * 把注释与字符串内容挖成等长空格（保留偏移）：调用点只在真代码里被识别，
 * 夹具字符串里写的 `vi.mock(...)` 不会被误判成站点。
 */
/**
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

/** @param {string} target @returns {string} */
function normalizeTargetPath(target) {
  return target
    .replaceAll("\\", "/")
    .replace(/\.(?:[cm]?[jt]sx?|json)$/, "")
    .replace(/\/index$/, "");
}

/**
 * 把 mock 说明符解析成仓库相对 src 路径（POSIX）；外部包/内置/tests 不算业务模块，非业务返回 null。
 * @param {string} target
 * @param {string} testRel
 * @returns {string | null}
 */
function resolveSrcTarget(target, testRel) {
  let raw = target;
  if (raw.startsWith("~/") || raw.startsWith("@/")) {
    raw = `src/${raw.slice(2)}`;
  } else if (raw.startsWith("./") || raw.startsWith("../")) {
    raw = path.posix.normalize(path.posix.join(path.posix.dirname(testRel), raw));
  } else {
    return null;
  }
  if (!raw.startsWith("src/")) {
    return null;
  }
  return normalizeTargetPath(raw);
}

/** @param {string} srcTarget @returns {boolean} */
function isAllowedBoundary(srcTarget) {
  return ALLOWED_BOUNDARY_PREFIXES.some(
    (prefix) =>
      srcTarget === prefix || srcTarget.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`),
  );
}

/** @typedef {{line: number, target: string}} MockSite */

/**
 * 列一份测试源码里的业务模块 mock 站点。
 * @param {string} source
 * @param {string} testRel
 * @returns {Array<MockSite>}
 */
function businessMocksInSource(source, testRel) {
  const masked = maskNonCode(source);
  const callRe = /\bvi\s*\.\s*(?:mock|doMock)\s*\(/g;
  const sites = [];
  let match = callRe.exec(masked);
  while (match !== null) {
    const target = readStringLiteral(source, match.index + match[0].length);
    if (target !== null) {
      const resolved = resolveSrcTarget(target, testRel);
      if (resolved !== null && !isAllowedBoundary(resolved)) {
        const line = source.slice(0, match.index).split(/\r?\n/).length;
        sites.push({ line, target: resolved });
      }
    }
    match = callRe.exec(masked);
  }
  return sites;
}

/**
 * @param {Array<MockSite>} sites
 * @returns {Map<string, {count: number, line: number}>}
 */
function countSites(sites) {
  /** @type {Map<string, {count: number, line: number}>} */
  const map = new Map();
  for (const site of sites) {
    const prev = map.get(site.target);
    if (prev === undefined) {
      map.set(site.target, { count: 1, line: site.line });
    } else {
      prev.count += 1;
      prev.line = Math.min(prev.line, site.line);
    }
  }
  return map;
}

/**
 * @param {Array<string>} args
 * @param {string} [input]
 * @returns {{ok: boolean, stdout: string, stderr: string}}
 */
function git(args, input) {
  const res = runCommand("git", args, {
    cwd: ROOT,
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    echo: false,
  });
  return {
    ok: res.status === 0,
    stdout: res.stdout,
    stderr: res.stderr,
  };
}

/** @param {string} rel @returns {string | null} */
function readIndexFile(rel) {
  const res = git(["show", `:${rel}`]);
  return res.ok ? res.stdout : null;
}

/** @param {string} rel @returns {string} */
function readHeadFile(rel) {
  const res = git(["show", `HEAD:${rel}`]);
  return res.ok ? res.stdout : "";
}

/**
 * @param {string} stdout
 * @returns {Array<{baselineRel: string, rel: string}>}
 */
function parseTestChanges(stdout) {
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
      if (isTestFile(newRel)) {
        changes.push({ baselineRel: oldRel, rel: newRel });
      }
    } else {
      const rel = parts[1] ?? "";
      if (isTestFile(rel)) {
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
function testChangesFromDiff(diffArgs) {
  const res = git(diffArgs);
  return res.ok ? parseTestChanges(res.stdout) : null;
}

/** 解析 `git diff --cached --name-status -M` 的 A/M/R 行。 */
function stagedTestChanges() {
  return testChangesFromDiff([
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
    const before = countSites(businessMocksInSource(baselineSource, baselineRel));
    const after = countSites(businessMocksInSource(afterSource, rel));
    for (const [target, current] of after) {
      const previous = before.get(target)?.count ?? 0;
      if (current.count > previous) {
        problems.push(
          `${rel}:${current.line} 新增业务模块 mock「${target}」（原 ${previous} 处 → 现 ${current.count} 处）`,
        );
      }
    }
  }
  if (problems.length > 0) {
    log(`${TAG} ✗ 测试只替外部边界，禁止新增业务模块 vi.mock：`);
    for (const problem of problems) {
      log(`  ${problem}`);
    }
    log(
      "修法：业务依赖用参数注入 / 工厂 / adapter 传 fake；前端数据态走 MSW + 真实 tRPC 管线；" +
        "边界 fake 见 tests/harness（§11.29 / §11.30）。",
    );
    return 1;
  }
  log(`${TAG} ✓ 没有新增业务模块 mock（${changes.length} 份改动测试）`);
  return 0;
}

/** @param {(line: string) => void} log @returns {number} */
function runStagedCheck(log) {
  const changes = stagedTestChanges();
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
  const changes = testChangesFromDiff([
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
  const listed = git(["-c", "core.quotePath=false", "ls-files", "--", "*.test.ts", "*.test.tsx"]);
  if (!listed.ok) {
    log(`${TAG} 读不到测试文件清单（git ls-files 失败）`);
    return 2;
  }
  const totals = new Map();
  let files = 0;
  let sites = 0;
  for (const rel of listed.stdout.split(/\r?\n/)) {
    if (rel === "") {
      continue;
    }
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      continue;
    }
    /* 存量趋势读数直接读工作树当前内容：逐文件 git show 回放索引旧版会起 2000+ 个 git 子进程。 */
    const source = fs.readFileSync(abs, "utf8");
    const found = businessMocksInSource(source, rel);
    if (found.length > 0) {
      files += 1;
      sites += found.length;
      for (const site of found) {
        totals.set(site.target, (totals.get(site.target) ?? 0) + 1);
      }
    }
  }
  log(`${TAG} 存量读数：业务模块 mock ${sites} 处 / ${files} 份测试（只读趋势，不判红）`);
  for (const [target, count] of [...totals].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
    log(`  ${String(count).padStart(4)}  ${target}`);
  }
  return 0;
}

/**
 * @param {Array<string>} argv
 * @param {(line: string) => void} [log]
 * @returns {number}
 */
function main(argv, log = (line) => writeStdout(`${line}\n`)) {
  if (!git(["rev-parse", "--is-inside-work-tree"]).ok) {
    log(`${TAG} 不在 git 检出内，无法读取改动面`);
    return 2;
  }
  if (argv.includes("--report")) {
    return runReport(log);
  }
  if (argv.includes("--staged")) {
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
  ALLOWED_BOUNDARY_PREFIXES,
  businessMocksInSource,
  isAllowedBoundary,
  main,
  maskNonCode,
  resolveSrcTarget,
};
