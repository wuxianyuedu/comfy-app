#!/usr/bin/env node
/**
 * check-format 的扫描面与 oxfmt 收集（从 check-format.cjs 拆出）。
 * 负责 glob/扫描面判定与 oxfmt 调用收集；CLI 判决仍在 check-format.cjs。
 */
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { runGateStep } = require("../launcher-core/shell.mjs");
// 本模块不需要 gate-log 辅助函数
const ROOT = process.cwd();
function resolveOxfmtEntry() {
  const fromEnv = process.env["COMFYAPP_OXFMT_ENTRY"];
  if (fromEnv) {
    return fs.existsSync(fromEnv) ? fromEnv : null;
  }
  try {
    // 按扫描根解析：门禁在仓库根被调用，本地 `node_modules/oxfmt` 就是它的依赖。
    // 取 `oxfmt/package.json` 而不是直接 resolve `oxfmt/bin/oxfmt`：后者可能被包的
    // `exports` 字段挡住（子路径不导出），前者是常见可解析面；两者都失败时退回按
    // 扫描根拼路径（与 prettier 时代「任何一档都不许回落成 0 个未过」同口径）。
    const pkg = createRequire(path.join(ROOT, "noop.js")).resolve("oxfmt/package.json");
    return path.join(path.dirname(pkg), "bin", "oxfmt");
  } catch {
    const fallback = path.join(ROOT, "node_modules", "oxfmt", "bin", "oxfmt");
    return fs.existsSync(fallback) ? fallback : null;
  }
}

const GLOBS = ["**/*.{ts,tsx,js,jsx,mjs,cjs,mdx}", "**/*.md", "**/*.json"];

/** 全量档的扫描根：**整仓一次扫**。
 *
 * 从前这里是五个目录（`src` / `.storybook` / `scripts` / `tools` / `e2e`），于是
 * `docs/**`、`changelog.d/**`、`drizzle/**`、`src-tauri/**` 与**根级文件**（`README.md`、
 * `AGENTS.md`、`knip.json` …）根本不在任何一个根下 —— 即使扩展名进了 `GLOBS` 也判不到，
 * 那正是「声明在哪判」与「实际判到哪」分家的形态（文件头 §13.5.12 那一族）。
 *
 * 改成 `.` 之后，扫描面由 oxfmt 自己认的 `.gitignore` 决定（实测扫 6971 份 / 跟踪 7152 份，
 * `.tmp` 之类未被跟踪的目录不进面），判决面照旧由下面同一份 `GLOBS` ∖ `IGNORE_GLOBS`
 * 收口（`isScanned()`）—— 只有一份真源，不再有「根没列进去 ⇒ 整类文件没人判」这个洞。
 * ⚠️ 这一半**只管全量档**（默认 / `--report`，）：`IGNORE_GLOBS` 是「存量迁移」
 * 的白名单，不是「这些文件不用管格式」的白名单 —— 改动面两档（`--staged` / `--changed`）
 * 的扫描面是**改动面 ∩ `GLOBS`**，不过 `IGNORE_GLOBS`（见 `isChangedFaceFile()`）。 */
const SCAN_ROOTS = ["."];

/** 白名单(glob,相对仓库根):① 高频 churn 路径;② 非源码产物(构建输出)。见文件头注释。
 * ⚠️ 它**只对全量档生效**（默认 / `--report`，）：改这两档立论的时候
 * （棘轮时代「高频 churn 不想每次排障都带格式 diff」）硬闸还没来；翻成硬闸之后
 * （§13.5.1，）这条理由对「判本次改动」的两档已经不成立 —— 那两档
 * 对存量本来就不红（改动面收窄）。`scripts/` `tools/` `e2e/` 已于
 * 从这一份移出（存量清零，全量档要开始判它们）；剩下的条目是「存量还没迁完」的
 * `tests/` `public/` 等，以及根级配置与非源码产物。所以改动面两档（`--staged` /
 * `--changed`）的扫描面不过这一份（`isChangedFaceFile()`），全量档照旧。 */
const IGNORE_GLOBS = [
  "tests/**",
  "public/**",
  "docs/api/**",
  "docs/generated/**",
  /* `drizzle/**` 是 `drizzle-kit generate` 写的快照（外部生成器，样式不由本仓决定）：
   * 纳入判面等于「谁跑一次 generate 谁就得再跑一次 oxfmt」，而那批文件的内容本身
   * 也不接受人手改。 加 `json` 时实测这批现在是干净的，先豁免以免
   * 与外部工具互掐；要收的话得先确认旧版 drizzle-kit 的输出风格。 */
  "drizzle/**",
  /* ② 非源码产物:Rust 壳的构建输出(被嵌套的 src-tauri/.gitignore 忽略)。 */
  "src-tauri/target/**",
  /* 根级配置：`*.config.*` / `*.js` 是高频 churn 的一类，全量档整仓扫
   * 之后**这一条真的改变判决面**了（ 之前逐五个目录跑，根级文件本就不在面内，
   * 那条注释写的是「移不移出都不改变判决面」；整仓扫之后不再成立）。两份存量
   * （`drizzle.config.ts` / `oxlint.config.ts`）已迁到 oxfmt 100 列；它们的实际判决面是
   * `--changed` / `--staged`（被碰时才判），与全量档无关。 */
  "*.config.{js,ts,mjs,cjs}",
  "*.js",
];

/** @param {string} p */
function toPosix(p) {
  return p.split(path.sep).join("/");
}

/** @param {string} s */
function escapeRe(s) {
  return s.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/** 把 glob 转成正则(支持 `**` / `*` / `?` / `{a,b}`):不引依赖,口径可控。 */
/** @param {string} glob */
function globToRegExp(glob) {
  let out = "^";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob.slice(i, i + 3) === "**/") {
        out += "(?:.*/)?";
        i += 2;
      } else if (glob.slice(i, i + 2) === "**") {
        out += ".*";
        i += 1;
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += "[^/]";
    } else if (c === "{") {
      const close = glob.indexOf("}", i);
      if (close === -1) {
        out += String.raw`\{`;
        continue;
      }
      out += `(?:${glob
        .slice(i + 1, close)
        .split(",")
        .map(escapeRe)
        .join("|")})`;
      i = close;
    } else if (c === "/") {
      out += "/";
    } else {
      out += escapeRe(c ?? "");
    }
  }
  return new RegExp(`${out}$`);
}

const IGNORE_RES = IGNORE_GLOBS.map(globToRegExp);
const GLOB_RES = GLOBS.map(globToRegExp);

/** @param {string} rel */
function isIgnored(rel) {
  return IGNORE_RES.some((re) => re.test(rel));
}

/**
 * 扫描面的**正形态**:先由 `GLOBS` 认出「oxfmt 会看的文件」,再剔掉
 * `IGNORE_GLOBS`。两者是同一份白名单的两个方向,所以这里不重复任何目录名。
 * ⚠️ 只服务**全量档**（`SCAN_ROOTS` 的收口）；改动面两档走 `isChangedFaceFile()`。
 * @param {string} rel 仓库根相对 POSIX 路径
 */
function isScanned(rel) {
  return GLOB_RES.some((re) => re.test(rel)) && !isIgnored(rel);
}

/**
 * **改动面两档**（`--staged` / `--changed`）的扫描面：改动面 ∩ `GLOBS`，
 * **不过 `IGNORE_GLOBS`**。
 *
 * 为什么是两份判面：`IGNORE_GLOBS` 的立论是「高频 churn 路径纳入棘轮会让每次
 * 排障都产生格式 diff」—— 那是**棘轮时代**（存量冻结、`--write` 带整文件重排）的话。
 * 翻成硬闸之后，改动面两档对存量本来就不红（只判「这次改动带来的那批」），
 * 白名单在那两档上剩下的唯一效果就是「本仓自己的脚本 / 用例从来没被格式判据看过」
 * —— 而平台那一格真点到过 `scripts/**` 的文件（ 重跑现场：三份 `.mjs`/`.cjs`
 * 被点名），说明判据面**本该**含它。全量档照旧（存量迁移另有 的账；
 * 迁完 scripts/tools/e2e 后，只剩 `tests/**` 与根级匹配 `GLOBS` 的文件不在
 * 全量档面内（2026-11-07 实测 tests 368 份 + 根级 7 份；其中根级 2 份的格式债已由
 * 清掉）—— 谁碰谁迁）。
 *
 * @param {string} rel 仓库根相对 POSIX 路径
 */
function isChangedFaceFile(rel) {
  return GLOB_RES.some((re) => re.test(rel));
}

/** 本次提交是不是一个**待落地的合并提交**（`$GIT_DIR/MERGE_HEAD` 在场）。
 * 判据只有一份：`git-dir.mjs` 的 `hasInProgressMerge` —— 那里写清了为什么只有这一个
 * 信号算数（`merge-base` / `--is-ancestor` 都看不出来，HEAD 还没动），以及为什么
 * 不能硬拼 `<根>/.git/MERGE_HEAD`（链接工作树里 `.git` 是个文件，拼出来的路径永远读不到）。
 * `require(esm)` 与下面 `--changed` 那一档同形（Node 24 认得了），而 `git-dir.mjs`
 * 只依赖 node 内置 —— 沙箱夹具那份依赖抄得动。 */

/**
 * @param {string} entry
 * @param {string[]} targets
 * @param {string} subject
 * @returns {string[]}
 */
function oxfmtCheckTargets(entry, targets, subject) {
  const args = ["--check", ...targets];
  /* 预算保持 600s。 */
  const res = runGateStep(process.execPath, [entry, ...args], {
    cwd: ROOT,
    // 单文件清单在超大仓库里能到几百 KB；默认 1 MB 会把 stdout 截成空串，
    // 那正好落进上面第三条要拦的形态 —— 宁可显式给大。
    maxBuffer: 64 * 1024 * 1024,
    timeoutMs: 600_000,
  });
  if (res.error) {
    console.error(
      `[format] 无法执行 oxfmt（${res.error.code ?? "UNKNOWN"}）：${res.error.message}\n` +
        `[format] 实际命令：${process.execPath} ${entry} ${args.join(" ")}`,
    );
    const gateError = Object.assign(new Error("FORMAT_FAIL_CLOSED"), { gateExit: 2 });
    throw gateError;
  }
  if (res.status === null) {
    console.error(
      `[format] oxfmt 被信号终止（${res.signal ?? "unknown"}），不是「没有差异」。\n` +
        `[format] 入口 ${entry}，${subject}。`,
    );
    const gateError = Object.assign(new Error("FORMAT_FAIL_CLOSED"), { gateExit: 2 });
    throw gateError;
  }
  /* 排查逃生口（默认关）：`COMFYAPP_FORMAT_DEBUG=1` 时把 oxfmt 的原始读数
   * 原样吐出来 —— 判据自测在「本地绿、CI 红」的形态下，没有这批读数就只能猜
   * （脏文件被判干净时，到底是没扫到还是没认出来，两种修法完全不同）。
   * 走 **stdout** 而不是 stderr：夹具把成功那档的 `output` 折成纯 stdout，
   * 打 stderr 这批读数在「判据成功退出」的用例里永远看不见。 */
  if (process.env["COMFYAPP_FORMAT_DEBUG"]) {
    /* `stdout` 实测在子进程起不来时是 `undefined`、失败时 `error` 才有值 —— 下面那个
     * `?? ver.error` 就是为这一支写的（`@types/node` 把它们按 `encoding` 声明成非空）。 */
    const ver = /** @type {{ stdout?: string, error?: unknown }} */ (
      runGateStep(process.execPath, [entry, "--version"], { timeoutMs: 30_000 })
    );
    console.log(
      `[format][debug] ROOT=${ROOT}\n` +
        `[format][debug] oxfmt --version=${JSON.stringify(ver.stdout ?? ver.error)}\n` +
        `[format][debug] oxfmt status=${res.status} stdout=${JSON.stringify(res.stdout)}\n` +
        `[format][debug] oxfmt stderr=${JSON.stringify(res.stderr)}`,
    );
  }
  /** @type {string[]} */
  const lines = (res.stdout || "")
    // **先剥 ANSI 颜色码再解析**：oxfmt 会给文件名上色（实测 CI 侧 ESC 序列），
    // 带码的「文件名」过不了 `isScanned` 的路径形态，整张清单会被悄悄滤成空。
    .replaceAll(new RegExp(`${String.fromCodePoint(0x1b)}\\[[0-9;]*m`, "g"), "")
    .split("\n")
    .map((line) => line.trim())
    // 有差异行形如 `src/foo.ts (12ms)`；其余是摘要行，认不出的行一律丢掉。
    .map(
      (line) => line.match(/^(?<label>.+?)\s+\(\d+(?:\.\d+)?(?:ms|s)\)$/)?.groups?.["label"] ?? "",
    )
    .filter((line) => line !== "" && !line.startsWith("["));
  if (res.status !== 0 && res.status !== 1) {
    console.error(
      `[format] oxfmt 执行失败(exit ${res.status}):\n${res.stderr || res.stdout || ""}`,
    );
    const gateError = Object.assign(new Error("FORMAT_FAIL_CLOSED"), { gateExit: 2 });
    throw gateError;
  }
  if (res.status === 1 && lines.length === 0) {
    console.error(
      "[format] oxfmt 退出 1（「有差异」）却没有列出任何文件 —— 按 fail-closed 判定为\n" +
        "[format] 「命令没跑成」，不是「全库干净」。真实仓里出现这一行请贴出入口与\n" +
        "[format] 下面这段 stderr。",
    );
    if (res.stderr) {
      console.error(`[format] stderr: ${String(res.stderr).trim()}`);
    }
    const gateError = Object.assign(new Error("FORMAT_FAIL_CLOSED"), { gateExit: 2 });
    throw gateError;
  }
  return lines;
}

/** 相对路径归一 + 白名单收口（两条收集器同一段，收在这里）。 */
/**
 * @param {string} f
 * @param {Set<string>} found
 */
function keepScanned(f, found) {
  const rel = toPosix(path.relative(ROOT, path.resolve(ROOT, f)));
  // 传 `.` 给 oxfmt 会把它认识的语言（md / json / css / yaml / toml …）一并扫到，
  // 本格的面仍是 `GLOBS` ∖ `IGNORE_GLOBS` —— 用 isScanned 收口。
  if (!isScanned(rel)) {
    return;
  }
  found.add(rel);
}

/**
 * 全库档：**整仓一次扫**（`SCAN_ROOTS`，），判决面由 `isScanned()` 收口。
 * 判据不变 —— 「未过 oxfmt 的文件一个都不许有」。
 */
/** @param {string} entry */
function collectUnformatted(entry) {
  const found = new Set();
  for (const root of SCAN_ROOTS) {
    /* 不存在的根直接跳过：oxfmt 对「一个目标文件都没有」的根会报
     * `Expected at least one target file...` 并以退出 2 收场 —— 那不是「有差异」
     * 也不是「没跑成」，而是「这一根没有账可算」（判据自测的临时仓库就没有
     * `.storybook`，实测把整条门打成了 fail-closed 的 exit 2）。真实仓两个根都在，
     * 这条跳过不改真实仓的判决面。 */
    if (!fs.existsSync(path.join(ROOT, root))) {
      continue;
    }
    for (const f of oxfmtCheckTargets(entry, [root], `扫描根 ${root}`)) {
      keepScanned(f, found);
    }
  }
  return [...found].sort();
}

/**
 * 点名档：对**给定的一批文件**分批跑（`--changed` 与 `--staged` 共用）。
 *
 * 为什么要分批：改动面可以很大（实测一次注释批注 PR 带 717 份），Windows 的
 * 命令行长度上限约 32K 字符，整批塞一条命令会在半路被截 —— 200 份一批
 * （约 10K 字符）给足余量。fail-closed 规则**逐批**生效：任何一批被信号杀 /
 * 退出码越界 / 退出 1 却不交清单，整条门当场 exit 2，不许把「后半批没跑」
 * 读成「全干净」。
 *
 * 删除不进判面：改动面（`git diff` 的两档都一样）会把**删除**的
 * 路径一并列进来，而 oxfmt 按路径读**工作区** —— 删除项已无字节可判，靶子全剩
 * 不下时它以「Expected at least one target file」退出 2，纯删除的提交就被误拦
 * （ 删 14 份垫片当场被拦）。那不是「有差异」也不是「没跑成」，是「这一批
 * 没有账可算」，与全量档对不存在扫描根的跳过同一立论；剔掉几份必须念出来。
 */
/**
 * @param {string} entry
 * @param {string[]} files
 */
function collectUnformattedFiles(entry, files) {
  const existing = files.filter((f) => fs.existsSync(path.join(ROOT, f)));
  if (existing.length !== files.length) {
    console.log(
      `[format] ${files.length - existing.length} 份是删除（工作区已无该文件），不进格式判面；` +
        `余 ${existing.length} 份照判。`,
    );
  }
  if (!existing.length) {
    return [];
  }
  const found = new Set();
  const CHUNK = 200;
  for (let i = 0; i < existing.length; i += CHUNK) {
    const batch = existing.slice(i, i + CHUNK);
    const subject = `点名 ${batch.length} 份（第 ${Math.floor(i / CHUNK) + 1} 批）`;
    for (const f of oxfmtCheckTargets(entry, batch, subject)) {
      /* 点名档的面 = `GLOBS` 减**空**（不过 `IGNORE_GLOBS`，）：
       * `IGNORE_GLOBS` 是**全量档的存量豁免**（ 的迁移账），不是「这类文件
       * 永远不许查」。这里若复用 `keepScanned()`，`scripts/**` / `tests/**` 的命中会被
       * 静默滤掉，整张清单悄悄变成「命中 0 个」—— 正是 要治的那一格
       * （单元用例 `tests/check-format.test.ts` 的「暂存 scripts/*.cjs」钉着）。 */
      const rel = toPosix(path.relative(ROOT, path.resolve(ROOT, f)));
      if (isChangedFaceFile(rel)) {
        found.add(rel);
      }
    }
  }
  return [...found].sort();
}

/** 入口解析失败的统一出口（原文一字不改：有测试钉着「找不到 oxfmt 入口」这句）。 */
function entryMissing() {
  /* 「取不到格式化器(oxfmt)」与「全库都格式化好了」是两种结论，必须走不同的门。
   * 旧代码在这一档会一路走到 `[format] OK`（空清单 = 0 个未过），
   * 也就是门禁在依赖缺失 / 形态选错的机器上**静默放行**（台账 E11）。 */
  console.error(
    "[format] 找不到 oxfmt 入口：本地 node_modules 里没有它，" +
      "`COMFYAPP_OXFMT_ENTRY` 也没给。\n" +
      "[format] 以 exit 2 结束 —— 判据没跑成不许读成「全库干净」。",
  );
  const gateError = Object.assign(new Error("FORMAT_FAIL_CLOSED"), { gateExit: 2 });
  throw gateError;
}

/** 三档共用的判决出口（红 ⇒ 退 1 并给修复出路；绿 ⇒ gatePass）。 */

module.exports = {
  GLOBS,
  SCAN_ROOTS,
  IGNORE_GLOBS,
  toPosix,
  globToRegExp,
  isIgnored,
  isScanned,
  isChangedFaceFile,
  resolveOxfmtEntry,
  oxfmtCheckTargets,
  keepScanned,
  collectUnformatted,
  collectUnformattedFiles,
  entryMissing,
};
