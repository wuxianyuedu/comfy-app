#!/usr/bin/env node
/**
 * check-test-boundary-mocks.cjs —— 测试只替外部边界，新增业务模块 `vi.mock` 阻断门禁。
 *
 * 口径（docs/standards/11-测试与可观测性.md §11.30）：
 *   · 允许替外部边界：网络 / 时间 / 随机数 / 文件系统 / 子进程 / ComfyUI HTTP / 临时数据库，
 *     以及明列在 ALLOWED_BOUNDARY_PREFIXES 的基础设施适配器；
 *   · 业务模块之间禁止再新增整模块 `vi.mock` / `vi.doMock`：用参数注入、工厂或 adapter 传 fake，
 *     前端数据态走 MSW（`tests/helpers/trpc-msw.ts` / `tests/harness/render.tsx`）。
 *
 * 判据是「暂存面按文件计数不增长」：
 *   · `--staged`：对比 HEAD（或改名前的旧路径）与暂存索引里每份测试的**业务模块 mock 目标计数**，
 *     任一目标计数变大或出现新目标 ⇒ 退 1；挪行、格式化、删除存量不误报；
 *   · `--base <ref>`：平台重档形态（干净快照、没有暂存区），按 `<ref>...HEAD` 的 diff
 *     比较基线树与 HEAD 里改动测试的业务模块 mock 计数，口径同 `--staged`；
 *   · `--report`：只读统计全仓存量的测试业务 mock 数（趋势读数，恒退 0）；
 *   · 退 2 = git 读取失败 / 不在 git 检出（没跑成，不冒充「没有新增」）。
 *
 * 静态字符串字面量之外的动态目标（变量、拼接）不在这里猜；本判据只认 `vi.mock("…")` 形态。
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");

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
 * 从 `(` 之后读取静态字符串字面量（单/双引号；模板串按字面）。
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
 * 把 mock 说明符解析成仓库相对 src 路径（POSIX）；外部包/Node 内置/tests 不算业务模块，非业务返回 null。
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
  const res = spawnSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return {
    ok: res.status === 0,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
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
 * 解析 `git diff --name-status -M` 的 A/M/R 行，只留测试文件。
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
  const res = git(["-c", "core.quotePath=false", ...diffArgs]);
  return res.ok ? parseTestChanges(res.stdout) : null;
}

/** 解析 `git diff --cached --name-status -M` 的 A/M/R 行。 */
function stagedTestChanges() {
  return testChangesFromDiff(["diff", "--cached", "--name-status", "-M", "--diff-filter=AMR"]);
}

/**
 * 按同一口径比较改动测试的基线树与当前树。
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
 * @returns {number}
 */
function runBaseCheck(ref, log) {
  const baseRef = ref.trim();
  if (baseRef === "") {
    log(`${TAG} --base 要一条基线（用法：--base <ref>）—— 拿不到基线就没有判决面`);
    return 2;
  }
  const changes = testChangesFromDiff([
    "diff",
    "--name-status",
    "-M",
    "--diff-filter=AMR",
    `${baseRef}...HEAD`,
  ]);
  if (changes === null) {
    log(`${TAG} 读不到 ${baseRef}...HEAD 的改动清单（git diff 失败）`);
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
  const listed = git(["ls-files", "--", "*.test.ts", "*.test.tsx"]);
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
    const res = git(["show", `:${rel}`]);
    const source = res.ok ? res.stdout : null;
    if (source === null) {
      continue;
    }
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
function main(argv, log = (line) => process.stdout.write(`${line}\n`)) {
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
  log(
    `${TAG} 用法：node scripts/gates/check-test-boundary-mocks.cjs --staged | --base <ref> | --report`,
  );
  return 2;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
module.exports = {
  ALLOWED_BOUNDARY_PREFIXES,
  businessMocksInSource,
  isAllowedBoundary,
  main,
  maskNonCode,
  resolveSrcTarget,
};
