#!/usr/bin/env node
/**
 * check-coverage-subdomain-thresholds.cjs —— `src/lib` 的每个子域都必须有覆盖率门槛桶
 * （ISSUE #5444，规范 §18.6）。
 *
 * ── 立案现场 ──────────────────────────────────────────────────────
 *
 * §18.6 写着「新增子域必须同批按实测值设门槛、只升不降」，而这条纪律的**唯一执行者**
 * 是会算覆盖率数字的那一档（`pnpm check:all` 的 `test` 条目 / 每日档的
 * `full-suite-run.mjs --enforce-coverage`）。那两档都跑在**全量**上 —— 全量不在 PR 档
 * （§13.5.21），所以一条 PR 新增了 `src/lib/<新子域>/`、桶一个都没登记，那一跑照样绿，
 * 最晚要等到每日档（次日）才可能响，而那还得等到那个子域的行被某条用例**没**覆盖到。
 * 换句话：**「登记」这一步完全没有自动化看守**。
 *
 * ── 判什么 ────────────────────────────────────────────────────────
 *
 * 零覆盖率数据依赖（纯文本 + 目录遍历，秒级，进得了 PR 档）：
 *
 *   ① `src/lib` 名下每个**子域目录**（`src/lib/<name>/`，`DOMAINS` 登记的域）必须被
 *      **至少一个门槛桶**命中 —— 桶 = `scripts/gates/coverage/thresholds-*.mjs` 的键；
 *   ② `coverage.include` 也必须**整目录地在场**（`src/lib/<name>/**` 或更宽的
 *      `src/lib/**`）：只登记桶、收集面不进去，一样是「门槛在报告里没有对象」的静默失效
 *      （`ui/file-picker.tsx` 的前车之鉴）；
 *   ③ 根目录的 `DOMAIN_EXEMPT` 模块不受①约束 —— 它们不是子域，由单文件桶各自登记。
 *
 * ── 刻意不判的 ────────────────────────────────────────────────────
 *
 *   · **门槛的数字**：低了 / 高了是「实测值」的问题，要有覆盖率数据才能回答，那是
 *     `check:all` 与每日档的事（§18.6 的「只升不降」由人签）；
 *   · **一个子域该有几个桶**：一处目录级桶与「逐文件 12 条桶」都满足本条，本条只拦
 *     「一个都没有」；
 *   · **桶 ⇄ 文件存在性**：那是 `tests/coverage-targets-exist.test.ts` 的活，不在这里抄。
 *
 * 读不到扫描面（子域清单或桶清单为空）不判绿：按「没跑起来」退 2（§13.6.3）。
 *
 * 用法：
 *   node scripts/gates/check-coverage-subdomain-thresholds.cjs            # 检查
 *   node scripts/gates/check-coverage-subdomain-thresholds.cjs --report    # 只出清单不判失败
 *
 * 退出码：0 一致；1 有缺口（逐条点名）；2 输入读不全（不构成结论）。
 */
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

/* `globToRegExp` 与格式判据共用同一份实现（§12.18：不抄第二份 glob 语义）。
 * `tests/coverage-targets-exist.test.ts` 判同一批键时用的也是它。 */
const { globToRegExp } = require("./check-format.cjs");
const { scriptArgs } = require("../lib/cli.mjs");
const { writeStdout } = require("../lib/gate.mjs");

const ROOT = path.resolve(__dirname, "../..");
const LIB_DIR = path.join(ROOT, "src", "lib");
const COVERAGE_DIR = path.join(__dirname, "coverage");
const REPORT_ONLY = new Set(scriptArgs()).has("--report");

/* 静态 import 会让本文件在还没装依赖时也把 ESM 求值走一遍；而这些门槛表是纯数据，
 * 用动态 import 读它们与 `check-on-demand-duties.cjs` 读 `FRESHNESS_TRACKS` 同形。 */
async function loadModule(/** @type {string} */ absPath) {
  return import(pathToFileURL(absPath).href);
}

/** 分层门槛表的核心领域 / 关键文件分片（全局 `src/**` 底线不参与子域判定）。 */
const THRESHOLD_FILES = [
  "thresholds-layer-server.mjs",
  "thresholds-layer-lib.mjs",
  "thresholds-layer-key-files.mjs",
];

/** 判据自己不许静默降级：解析失灵时最容易退化成「0 个桶、全绿」。 */
const MIN_BUCKETS = 30;
const MIN_SUBDOMAINS = 10;

const problems = /** @type {string[]} */ ([]);
const errMsg = (/** @type {unknown} */ e) => (e instanceof Error ? e.message : String(e));

/** 目录下有没有「代码文件」（只认源码后缀，不含测试 / 快照）。 */
function hasSourceFiles(/** @type {string} */ dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((e) => {
    if (e.isDirectory()) {
      return false;
    }
    return /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(e.name) && !/\.(?:test|spec)\./.test(e.name);
  });
}

/** `src/lib` 的子域目录（有目录名即算，与 `DOMAINS` 的登记面同口径）。 */
function libSubdomains(libDir = LIB_DIR) {
  let entries;
  try {
    entries = fs.readdirSync(libDir, { withFileTypes: true });
  } catch (error) {
    return { error: `读不到 src/lib：${errMsg(error)}` };
  }
  return {
    names: entries
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"))
      .map((e) => e.name)
      .sort(),
  };
}

async function thresholdAndIncludeKeys({ coverageDir = COVERAGE_DIR, root = ROOT } = {}) {
  /** @type {Array<string>} */
  const buckets = [];
  /** @type {Array<string> | undefined} */
  let include;
  const loadProblems = THRESHOLD_FILES.filter(
    (file) => !fs.existsSync(path.join(coverageDir, file)),
  );
  if (loadProblems.length > 0) {
    return { error: `缺门槛分片：${loadProblems.join(", ")}` };
  }
  /* 三份分片并行 import（依次 await 在循环里会让 lint 的 `no-await-in-loop` 拦下，
   * 而在三份纯数据模块上串行也确实没有理由）。 */
  const mods = await Promise.all(
    THRESHOLD_FILES.map((file) => loadModule(path.join(coverageDir, file))),
  );
  for (const [i, mod] of mods.entries()) {
    const table = mod.COVERAGE_THRESHOLDS;
    if (!table || typeof table !== "object") {
      return { error: `${THRESHOLD_FILES[i]} 没有导出 COVERAGE_THRESHOLDS` };
    }
    buckets.push(...Object.keys(table));
  }
  const includeAbs = path.join(coverageDir, "include.mjs");
  if (!fs.existsSync(includeAbs)) {
    return { error: `缺 ${path.relative(root, includeAbs)}` };
  }
  const includeMod = await loadModule(includeAbs);
  if (!Array.isArray(includeMod.COVERAGE_INCLUDE)) {
    return { error: "include.mjs 没有导出 COVERAGE_INCLUDE" };
  }
  include = includeMod.COVERAGE_INCLUDE;
  return { buckets, include };
}

/**
 * 一个子域目录的「探针路径」：目录里挑一份真实存在的源码文件，用它去撞 glob。
 *
 * 为什么不拿 `src/lib/<name>/**` 字符串直接比：桶键可能是目录级（`src/lib/x/**`），
 * 也可能是逐文件（`src/lib/x/foo.ts`），而 glob 的语义只有对着**真实文件**才成立。
 * 子域里一个源码文件都没有（只有测试 / 空目录）就无法判 —— 那种情况按「没有对象」
 * 跳过并念出来，不冒充结论。
 */
function probeFile(/** @type {string} */ dirAbs, /** @type {string} */ root = ROOT) {
  /** @type {Array<string>} */
  const stack = [dirAbs];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) {
      continue;
    }
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const abs = path.join(cur, e.name);
      if (e.isDirectory()) {
        if (!e.name.startsWith(".")) {
          stack.push(abs);
        }
        continue;
      }
      if (!/\.(?:ts|tsx)$/.test(e.name) || /\.(?:test|spec)\./.test(e.name)) {
        continue;
      }
      return path.relative(root, abs).split(path.sep).join("/");
    }
  }
  return null;
}

/**
 * 判据本体（纯函数式，输入全是「已解析好的数据」）—— 抽出来是为了让用例能喂替身
 * （`tests/coverage-subdomain-thresholds.test.ts` 不搭临时仓库就能覆盖三种缺口形状）。
 *
 * @param {{subdomains: Array<string>, buckets: Array<string>, include: Array<string>,
 *          root?: string, libDir?: string}} input
 * @returns {{noBucket: Array<string>, noCollect: Array<string>, noProbe: Array<string>}}
 */
function evaluateSubdomains({ subdomains, buckets, include, root = ROOT, libDir = LIB_DIR }) {
  /* 键里带转义（`String.raw` 登记的动态段 / 括号分组），比之前先脱转义 —— 与
   * `tests/coverage-targets-exist.test.ts` 同一口径。 */
  /* 门槛键是 `String.raw` 形态的转义 glob，比之前先脱转义 —— 与
   * `tests/coverage-targets-exist.test.ts` 同一口径（那里叫 `unescapeGlob`）。 */
  const unescapeGlob = (/** @type {string} */ glob) => glob.replaceAll("\\", "");
  const bucketRes = buckets.map((key) => ({ key, re: globToRegExp(unescapeGlob(key)) }));
  const includeRes = include.map((glob) => ({ glob, re: globToRegExp(unescapeGlob(glob)) }));

  /** 子域 ⇄ 命中它的桶；没命中就是缺口。 */
  const noBucket = [];
  /** 子域里一个源码文件都没有 —— 不判，但要念出来（不冒充「已覆盖」）。 */
  const noProbe = [];
  /** 桶在、收集面不在 —— 门槛在报告里没有对象（`ui/file-picker.tsx` 那一族）。 */
  const noCollect = [];

  for (const name of subdomains) {
    const dirAbs = path.join(libDir, name);
    if (!hasSourceFiles(dirAbs)) {
      noProbe.push(`src/lib/${name}/`);
      continue;
    }
    const probe = probeFile(dirAbs, root);
    if (!probe) {
      noProbe.push(`src/lib/${name}/`);
      continue;
    }
    const hits = bucketRes.filter((b) => b.re.test(probe));
    if (hits.length === 0) {
      noBucket.push(`src/lib/${name}/（探针 ${probe}）`);
      continue;
    }
    /* 收集面（`coverage.include`）必须**整目录**在场：逐文件桶只在 include 里点自己那几份
     * 是不够的 —— 新增一份文件照样掉出报告。所以这里认的是「目录级 glob」，
     * 不是「这个探针文件被某一条 include 命中」。 */
    const collected = includeRes.some((i) => i.re.test(`src/lib/${name}/__any__.ts`));
    if (!collected) {
      noCollect.push(`src/lib/${name}/`);
    }
  }

  return { noBucket, noCollect, noProbe };
}

async function main() {
  const sub = libSubdomains();
  if ("error" in sub && sub.error) {
    process.stderr.write(`[coverage-subdomain] ${sub.error}\n`);
    return 2;
  }
  const names = ("names" in sub ? sub.names : undefined) ?? [];

  const loaded = await thresholdAndIncludeKeys();
  if ("error" in loaded && loaded.error) {
    process.stderr.write(`[coverage-subdomain] ${loaded.error}\n`);
    return 2;
  }
  const buckets = ("buckets" in loaded ? loaded.buckets : undefined) ?? [];
  const include = ("include" in loaded ? loaded.include : undefined) ?? [];

  if (buckets.length < MIN_BUCKETS) {
    process.stderr.write(
      `[coverage-subdomain] 只解析出 ${buckets.length} 个门槛桶（下限 ${MIN_BUCKETS}）—— ` +
        "门槛表的分片结构变了？本判据没有对象，不构成结论\n",
    );
    return 2;
  }
  if (names.length < MIN_SUBDOMAINS) {
    process.stderr.write(
      `[coverage-subdomain] 只找到 ${names.length} 个子域目录（下限 ${MIN_SUBDOMAINS}）—— ` +
        "src/lib 的布局变了？本判据没有对象，不构成结论\n",
    );
    return 2;
  }

  const { noBucket, noCollect, noProbe } = evaluateSubdomains({
    subdomains: names,
    buckets,
    include,
  });

  if (REPORT_ONLY) {
    writeStdout(
      `[coverage-subdomain] ${names.length} 个子域，${names.length - noBucket.length - noProbe.length} 个有桶\n`,
    );
    return 0;
  }

  for (const item of noBucket) {
    problems.push(
      `${item} 没有任何覆盖率门槛桶 —— ` +
        "§18.6 要求新增子域同批按实测值登记门槛（`scripts/gates/coverage/thresholds-*.mjs`）",
    );
  }
  for (const item of noCollect) {
    problems.push(
      `${item} 有条目但不在 \`coverage.include\` 的收集面里 —— ` +
        "门槛在覆盖率报告里没有对象，等于静默失效（`ui/file-picker.tsx` 的前车之鉴）",
    );
  }

  if (noProbe.length > 0) {
    writeStdout(
      `[coverage-subdomain] 跳过 ${noProbe.length} 个子域（目录里没有源码文件，判不了）：` +
        `${noProbe.join(", ")}\n`,
    );
  }

  if (problems.length > 0) {
    process.stderr.write(
      [
        `[coverage-subdomain] ${problems.length} 处缺口（口径见规范 §18.6）：`,
        ...problems.map((p) => `  · ${p}`),
        "",
      ].join("\n"),
    );
    return 1;
  }

  writeStdout(
    `[coverage-subdomain] ${names.length} 个子域都有门槛桶且在收集面里（共 ${buckets.length} 个桶）\n`,
  );
  return 0;
}

module.exports = { evaluateSubdomains, MIN_BUCKETS, MIN_SUBDOMAINS };

/* 只在**直接执行**时跑主流程：被 `tests/**` import 时本模块只提供纯函数
 * （`evaluateSubdomains`），不能反过来把整个判据在测试进程里跑一遍并 `process.exit`
 * —— 那会把 vitest 的 worker 当场掐掉（表现为「unhandled error: process.exit unexpectedly
 * called」）。口径同 `check-format.cjs` 的 `require.main === module` 那一档。 */
if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    /** @param {unknown} error */ (error) => {
      const msg = error instanceof Error ? (error.stack ?? error.message) : String(error);
      process.stderr.write(`[coverage-subdomain] 执行故障：${msg}\n`);
      process.exit(2);
    },
  );
}
