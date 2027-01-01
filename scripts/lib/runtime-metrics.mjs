/**
 * runtime-metrics.mjs —— `scripts/lib` 公共运行时**迁移读数**的现算口径（唯一一份）。
 *
 * ## 它回答什么
 *
 * 「scripts 层有多少脚本还在自己写 spawn / 自己打 stdout / 自己拼 argv 读取」，
 * 以及「哪些脚本还没迁到 `scripts/lib` 上」。这些数字此前只以**手写 JSON**
 * （`scripts/lib/runtime-migration-metrics.json`）的形式存在 —— 手写的数是「某一天量的」，
 * 下一次有人问它、它还是那一天的值，而**没有任何东西**能发现它已经不作数。
 *
 * 所以这里把量法收成代码：数由目录现算，台账只留「收敛方向」与批量计划，不再抄第二份实测值。
 *
 * ## 三条要守的东西
 *
 *   1. **计的是「文件数」，不是「出现次数」**。同一份脚本里把 `process.stdout.write`
 *      写 20 遍与写 1 遍是同一件事：它还在这条待迁移的线上。按出现次数计，一次格式化
 *      或一次拆分就能让数字跳一下，读数会变成噪声。
 *   2. **口径在文件头，逐条列全**（`PATTERNS`）—— 口径改了、读数才会变；口径不写清，
 *      两个人数出两个数，而「谁对」无从判。
 *   3. **`scripts/lib/**` 自己不计入面**：公共层是新写法的落点（它当然会用到
 *      `process.stdout.write`），把它算进来等于让「越迁越多」在数学上必然成立。
 *
 * ## 与 `scripts/devtools/scripts-inventory.mjs` 的分工
 *
 * 那一份盘的是「谁在调谁 / 规模上限」（全量入口调用图）；这一份盘的是「谁还在手写
 * 公共层已经收掉的那几件事」（迁移面）。两者扫的是同一个 `scripts/`，但问的问题不同，
 * 不合并：合成一份会让「规模只降不增」与「迁移只增不减」两把方向相反的尺子挤在同一个出口。
 */
import fs from "node:fs";
import path from "node:path";

import { gitText } from "./git.mjs";

/**
 * 待迁移的**形态**（口径唯一出处）。每条命中即「这份文件还在这条线上」。
 *
 * 只收「公共层已经给出等价出口」的形态 —— 收一条 `scripts/lib` 没有对应物的形态，
 * 那条线就永远收不了尾，而读数会变成一个谁也修不掉的红灯。
 *
 * @type {ReadonlyArray<{id: string, label: string, re: RegExp, runtime: string}>}
 */
export const PATTERNS = [
  {
    id: "spawnDirect",
    label: "直连 child_process（spawnSync / execFileSync）",
    re: /(?:spawnSync|execFileSync)\(/,
    runtime: "lib/proc.mjs 的 runCommand / runGateStep",
  },
  {
    id: "stdoutWrite",
    label: "裸 process.stdout.write",
    re: /process\.stdout\.write\(/,
    runtime: "lib/gate.mjs 的 emitGateResult / formatGateJson / writeStdout",
  },
  {
    id: "argvSlice",
    label: "自取 process.argv.slice(2)",
    re: /process\.argv\.slice\(2\)/,
    runtime: "lib/cli.mjs 的 scriptArgs / hasFlag / getArgValue / parseCliArgs",
  },
];

/** 待迁移面的边界：`scripts/` 下的 `.mjs` / `.cjs`，排除公共层自己。 */
const LIB_PREFIX = "scripts/lib/";

/** @param {string} rel @returns {boolean} */
function inFace(rel) {
  return /\.(?:mjs|cjs)$/.test(rel) && !rel.startsWith(LIB_PREFIX);
}

/**
 * 取「待迁移面」的全部文件（跟踪在 git 里的，**现算**不是从清单读）。
 *
 * 用 `git ls-files` 而不是遍历磁盘：未跟踪的临时脚本不该把读数顶上去
 * （口径与 `scripts-inventory.mjs` 的 `trackedFiles()` 同一条）。
 *
 * @param {string} root
 * @returns {string[]}
 */
export function runtimeFaceFiles(root) {
  /* `-c core.quotePath=false`：git 默认把含非 ASCII 的路径 C 风格转义加引号
   * ⇒ 拿回来的「路径」不是磁盘上那个。读路径的 git 调用一律带这一句
   * （口径见 `docs/standards` 的路径引用那一节，用例 `tests/git-path-quoting.test.ts` 守着）。 */
  const listed = gitText(["-c", "core.quotePath=false", "ls-files", "scripts"], { cwd: root });
  if (!listed.ok) {
    throw new Error("取不到 git 跟踪清单（git ls-files 失败）");
  }
  return listed.out
    .split(/\r?\n/)
    .filter((rel) => rel !== "" && inFace(rel))
    .sort();
}

/**
 * 现算一次迁移读数。
 *
 * @param {string} root 仓库根
 * @param {{patterns?: ReadonlyArray<{id: string, re: RegExp, label?: string}>}} [options]
 *   `patterns` 只给用例用（喂合成形态）。生产路径不传，口径就是 `PATTERNS`。
 * @returns {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}}
 */
export function measureRuntimeMigration(root, options = {}) {
  const patterns = options.patterns ?? PATTERNS;
  const files = runtimeFaceFiles(root);
  /** @type {Record<string, number>} */
  const counts = {};
  /** @type {Record<string, string[]>} */
  const hits = {};
  for (const p of patterns) {
    counts[p.id] = 0;
    hits[p.id] = [];
  }
  for (const rel of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
      continue;
    }
    for (const p of patterns) {
      if (p.re.test(text)) {
        counts[p.id] = (counts[p.id] ?? 0) + 1;
        const list = hits[p.id] ?? (hits[p.id] = []);
        list.push(rel);
      }
    }
  }
  return { files: files.length, counts, hits };
}

/**
 * 已经 import 了公共层运行时的脚本（`lib/{cli,fs,gate,git,json,platform,proc,retry}.mjs`）。
 *
 * 「迁到公共层」的判据是**真的引用**，不是注释里提了一句 —— 所以只看 import / require
 * 的说明符字面量。
 *
 * @param {string} root
 * @returns {string[]}
 */
export function migratedScripts(root) {
  const re = /["']\.\.\/lib\/(?:cli|fs|gate|git|json|platform|proc|retry)\.mjs["']/;
  return runtimeFaceFiles(root).filter((rel) => {
    try {
      return re.test(fs.readFileSync(path.join(root, rel), "utf8"));
    } catch {
      return false;
    }
  });
}

/**
 * 迁移**进度**（一份读数，四个数 + 各形态的剩余与较上批变化）。
 *
 * 四个数各答一件事，少一个就有人会把它读成别的：
 *
 *   · `face`        —— 待迁移面（`scripts/` 下 `.mjs` / `.cjs`，不含公共层自己）；
 *   · `migrated`    —— 真的 import 了公共层的脚本份数（「迁了几份」）；
 *   · `pendingFiles`—— 仍命中至少一条形态的份数（「还要迁几份」）；
 *   · `cleanFiles`  —— 一条形态都不占的份数（`face - pendingFiles`，不是 `face - migrated`：
 *     两者口径不同，减出来的数会被读成「已经迁完的」，那正是最容易写错的一格）。
 *
 * 「较上批」= 与**上一次收紧前的读数**比：`--update` 是「一批做完」唯一的落账动作，它把
 * 收紧前的 `counts` 记进基线的 `previous`，所以「当前 − previous」就是这一批降了多少。
 * 缺 `previous` 时退回与基线自己比（差 0）：那是「还没有任何一批收过尾」的状态。
 *
 * @param {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}} measured
 * @param {string[]} migrated `migratedScripts()` 的结果
 * @param {Record<string, number>} [previousCounts] 上一批收紧前的三条形态份数（缺省 = 没有上一批）
 * @returns {{face: number, migrated: number, pendingFiles: number, cleanFiles: number,
 *   forms: Array<{id: string, label: string, runtime: string, remaining: number, previous: number, delta: number}>,
 *   pendingTotal: number, previousTotal: number, deltaTotal: number}}
 */
export function progressOf(measured, migrated, previousCounts = {}) {
  /** @type {Set<string>} */
  const pending = new Set();
  for (const list of Object.values(measured.hits)) {
    for (const rel of list) {
      pending.add(rel);
    }
  }
  const forms = PATTERNS.map((p) => {
    const remaining = Number(measured.counts[p.id] ?? 0);
    const previous = Number(previousCounts[p.id] ?? remaining);
    return {
      id: p.id,
      label: p.label,
      runtime: p.runtime,
      remaining,
      previous,
      delta: remaining - previous,
    };
  });
  const pendingTotal = forms.reduce((n, f) => n + f.remaining, 0);
  const previousTotal = forms.reduce((n, f) => n + f.previous, 0);
  return {
    face: measured.files,
    migrated: migrated.length,
    pendingFiles: pending.size,
    cleanFiles: measured.files - pending.size,
    forms,
    pendingTotal,
    previousTotal,
    deltaTotal: pendingTotal - previousTotal,
  };
}

/**
 * 进度行：把「待迁移面」的互斥二分类与「已 import 公共层」的重叠口径分开念。
 *
 * `face = pendingFiles + cleanFiles` 是完整划分；`migrated` 是另一把尺子（import 了公共层
 * 的份数），可以和这两类同时重叠，**不能**与前两类并排相加 —— 所以排在分号之后并明写
 * 「可重叠，不可相加」。
 *
 * @param {{face: number, migrated: number, pendingFiles: number, cleanFiles: number, pendingTotal: number, deltaTotal: number}} progress
 * @returns {string}
 */
export function formatProgressLine(progress) {
  return (
    `[scripts-runtime] 进度：待迁移面 ${progress.face} 份 = 仍待迁（命中至少一条形态）${progress.pendingFiles} 份` +
    ` + 干净（一条都不占）${progress.cleanFiles} 份；其中已 import 公共层 ${progress.migrated} 份` +
    `（与上述两类口径不同、可重叠，不可相加）· 三条形态合计 ${progress.pendingTotal} 份次（较上批 ${signed(progress.deltaTotal)}）`
  );
}

/**
 * 带符号的增减：`0` / `+3` / `−3`。
 *
 * @param {number} n
 * @returns {string}
 */
export function signed(n) {
  if (n === 0) {
    return "0";
  }
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

/** 域归属：`scripts/<域>/…` → `<域>`；顶层文件归 `<top>`。 */
const DOMAIN_LABEL = /** @type {Record<string, string>} */ ({
  gates: "本地 / 平台门禁",
  ci: "CI 流水线机制",
  devtools: "开发者工具",
  ship: "交付链（pnpm ship）",
  "affected-tests": "受影响用例链",
  "launcher-core": "启动编排（壳 / 端口 / 进程）",
  docs: "文档与 changelog 工具",
  build: "打包与产物",
  db: "数据库运维",
  platform: "CNB 平台协作",
  freshness: "新鲜度账",
  e2e: "端到端编排",
  tw4: "Tailwind v4 扫描",
  reformat: "格式化提交分离",
  "base-check": "被拦下时的基线复算",
  "dev-drive": "开发盘探测",
  lockfile: "lockfile 守卫",
  "ui-primitives": "UI 基元复用棘轮",
  "storybook-checks": "storybook 判据",
  doctor: "环境体检",
  "dev-next": "开发下一步聚合",
  "work-status": "开发状态总览",
});

/**
 * 按域分组的**待迁移清单**：一域一行，只列还命中了哪几条形态。
 *
 * 「按域分组而不是按文件名排序」是这份清单的用处所在：迁移是一个域一个域做的
 * （同一域里的脚本共用同一批依赖与同一套调用约定），一份平铺的六百行清单没人读，
 * 而按域分组能把「这一批大概多大、要动哪几条线」直接读出来。
 *
 * @param {string} root
 * @returns {Array<{domain: string, label: string, files: number, pending: Array<{path: string, lines: string[]}>}>}
 */
export function pendingByDomain(root) {
  const { hits } = measureRuntimeMigration(root);
  /** @type {Map<string, Set<string>>} */
  const byPath = new Map();
  for (const [id, list] of Object.entries(hits)) {
    for (const rel of list) {
      const set = byPath.get(rel) ?? new Set();
      set.add(id);
      byPath.set(rel, set);
    }
  }
  /** @type {Map<string, Array<{path: string, lines: string[]}>>} */
  const byDomain = new Map();
  for (const [rel, ids] of byPath) {
    const parts = rel.split("/");
    const domain = parts.length > 2 ? (parts[1] ?? "<top>") : "<top>";
    const list = byDomain.get(domain) ?? [];
    list.push({ path: rel, lines: [...ids].sort() });
    byDomain.set(domain, list);
  }
  return [...byDomain.entries()]
    .map(([domain, pending]) => ({
      domain,
      label: domain === "<top>" ? "顶层单件入口" : (DOMAIN_LABEL[domain] ?? domain),
      files: pending.length,
      pending: pending.sort((a, b) => a.path.localeCompare(b.path)),
    }))
    .sort((a, b) => b.files - a.files || a.domain.localeCompare(b.domain));
}

/* ── 迁移账（`runtime-migration-metrics.json`）的现算口径 ────────────────────
 *
 * 那份 JSON 记着「迁移前后各量了一次」：`before` 是历史读数（改不动），`after` 是
 * **今天的事实**。没有现算口径的话 `after` 就成了手写的数 —— 手写的数只有两种下场：
 * 过期，或被当成过期而随手改。下面这六个键就是那六条量法。
 *
 * 「`argv` 从 9 涨到 10」是那次迁移的读数反常：12 份脚本里有 2 份（`rust-coverage`
 * 与 `check-deps-freshness`）在迁移时**补写**了一行 `process.argv.slice(2)`（原本直接
 * 用 `process.argv`）。本批把这一行收进 `lib/cli.mjs` 的 `scriptArgs()` 之后它归零 ——
 * 这就是那次「为什么涨」的答案，写在这里供下一次读数反常时对照。
 */
/** 六条量法的口径（唯一出处，逐条写明量的是什么）。 */
export const DUPLICATE_HELPER_PATTERNS = Object.freeze({
  argv: /process\.argv\.slice\(2\)/g,
  repoRootLiteral: /path\.resolve\(import\.meta\.dirname,\s*"\.\.\/\.\./g,
  mainGuardLiteral: /^if \(process\.argv\[1\]/gm,
  spawnSync: /\bspawnSync\(/g,
  runGateStepShellImport: /\brunGateStep\b[^\n]*from "\.\.\/launcher-core\/shell\.mjs"/g,
  launcherShellImport: /from "\.\.\/launcher-core\/shell\.mjs"/g,
});

/**
 * **净收益判据**（对应迁移账 `after.totalLines` 高于 `before` 那一格）。
 *
 * 为什么不是 `totalLines`：那一格是「已迁的那 12 份脚本**今天**有多少行」。迁移那一提交
 * 它是**净删**的，之后这 12 份里被后续功能提交改过三份（一份就 +104 行），数字又涨回并
 * 超过了 `before` —— 那不是「迁移回退」，是「别的分支给其中一份加功能」。拿它做收敛判据，
 * 方向从一开始就错：它会随正常开发上下跳。
 *
 * 真正衡量「同一段逻辑还被抄了几遍」的是 `duplicateHelpers` 那六格（即
 * `DUPLICATE_HELPER_PATTERNS` 的键）—— 它们**逐格**要求比迁移前下降，由
 * `tests/scripts-lib-runtime.test.ts` 判。迁移允许脚本侧行数上升：公共层把三态退出码、
 * `--json` 协议、整树回收收成一份实现，代价是调用方要写 import 与参数对象。
 *
 * 键名从 `DUPLICATE_HELPER_PATTERNS` 现取（`Object.keys`）而不是另抄一份：抄一份就是
 * 第二把尺子，「加了一条量法却没人判它下降」从此不会有人发现。
 */
export const NET_BENEFIT_HELPER_KEYS = Object.freeze(Object.keys(DUPLICATE_HELPER_PATTERNS));

/**
 * 在给定的那几份脚本上量一次。
 *
 * @param {string} root 仓库根
 * @param {string[]} files 仓库相对路径清单（即 metrics 的 `migrated`）
 * @returns {{totalLines: number, duplicateHelpers: Record<string, number>}}
 */
export function countMigrated(root, files) {
  let totalLines = 0;
  /** @type {Record<string, number>} */
  const duplicateHelpers = {};
  for (const key of Object.keys(DUPLICATE_HELPER_PATTERNS)) {
    duplicateHelpers[key] = 0;
  }
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    totalLines += text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    for (const [key, re] of Object.entries(DUPLICATE_HELPER_PATTERNS)) {
      const hits = text.match(new RegExp(re.source, re.flags));
      if (hits) {
        duplicateHelpers[key] = (duplicateHelpers[key] ?? 0) + hits.length;
      }
    }
  }
  return { totalLines, duplicateHelpers };
}
