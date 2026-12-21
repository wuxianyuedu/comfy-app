#!/usr/bin/env node
// @ts-nocheck -- 提交门槛脚本:基础设施层文件长度硬闸(供 .githooks/pre-commit 调用)
/**
 * 基础设施层的文件长度**硬闸**（须为 0）—— 规范见 docs/standards/12-代码组织与文件结构.md §12.6 R5 / §12.13
 *
 * 背景：R5（`check-file-structure.cjs`）的扫描根**只有 `src`**，`check-function-length.cjs`、
 * `check-non-null-assertions.cjs`、`check-code-duplication.cjs` 也一样（`SCAN_DIR = "src"`）。
 * 于是「判据自己」这一层 —— `scripts/**` 的 `.cjs/.mjs` 与 `tools/**` 的 `.ps1`
 * （合计约 43k 行，与它管的 `src` 非测试代码同量级）—— 落在它自己立的硬闸之外：
 * 判据是**被执行的那部分代码**，它读不懂的时候表现为「这条判据恒绿」，而不是表现为报错。
 *
 * 根级配置同属这一层（ISSUE #4612）：`vitest.config.ts` 一族 `*.config.{ts,js,mjs,cjs}`
 * 住在仓库根、不在任何目录根下，两边扫描面都盖不住 —— 长到没人读得动也不会有信号。
 * 本判据把它们按**文件名**收进扫描面（`discernRoots()` 的根级文件名 + `isUnderAny()`
 * 的 `rel === root`，与 ci-incremental-gates 同一用法），只扫根层、不递归 ——
 * 子目录里的 `*.config.*` 归各自所在层管。
 *
 * ## 为什么是硬闸而不是棘轮
 *
 * 本判据此前是棘轮：超限文件记进 `scripts/.infra-file-size-baseline.json`，
 * `--update` 收紧、`--strict` 要求下降，默认档只提示不阻断。存量已拆到 **0 个**
 * （ISSUE #1811 第五刀：`dev-launcher.mjs` 按阶段拆进 `launcher-core/**`，5 份
 * 基础设施超限文件全部清零），于是两层都退化：棘轮无事可收紧、默认档恒绿。判据口径
 * 与扫描面一字未改，只把「有存量、逐批治理」那一层皮收掉 —— **新增一个 900 行以上
 * 的文件即阻断**。
 *
 * 这与 §12.6 R5 同口径（`src` 侧也在 ISSUE #1811 的 R5 项里翻成了硬闸）：
 * 「超限就要拆」不该因为文件住在 `scripts/` 还是 `src/` 而分两种态度。两档现在
 * 完全同形 —— 阈值同一个数（900）、都没有基线、都没有 `--update` / `--strict`。
 * （R5 翻闸前带的 `baselineRev`「按基线修订号同口径重数」机制是**棘轮才需要**的：
 * `src/**` 会被全库 prettier 治理刷新，同一份内容在不同「格式时代」行数不同；
 * 没有基线就没有两个格式时代要拉平。口径与那两次事故记在规范 §12.13.3。）
 *
 * 阈值取 **900，与 R5 同一个数**：一条维度只许有一个数。
 *
 * 排除清单刻意**不设**：一份「这些文件不受本条约束」的白名单正是最容易静默失效的形状
 * （改名 / 挪目录就看不见 = 假绿）。新增超限文件的正当出口只有一个 —— 拆。
 *
 * 用法：
 *   node scripts/gates/check-infra-file-size.cjs           # 检查(硬闸:命中即退 1)
 *   node scripts/gates/check-infra-file-size.cjs --report  # 只出清单不判失败(盘点用)
 *   --staged(钩子用)仅当暂存改动落在扫描面内才扫，口径见 §13.5.8.2
 */
const fs = require("node:fs");
const path = require("node:path");
const { discernRoots, skipUnlessStagedTouches, readStagedPaths } = require("./gate-scan-read.cjs");
const { renderProximityLines } = require("./file-size-proximity.cjs");
const {
  addedFilesOverLimit,
  judgeTouchedFiles,
  resolveBaseRef,
} = require("./file-size-ratchet.cjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(process.argv.slice(2));
const REPORT_ONLY = ARGS.has("--report");
const STAGED = ARGS.has("--staged");

/** 与 R5 同一把尺子：超过即进拆分候选。 */
const SPLIT_HINT_LINES = 900;

/**
 * **临近拆分提醒线**（ISSUE #3473）：到这个行数就点名让人规划拆分，不等撞闸。
 *
 * 它不是第二道闸 —— 「提醒做成闸」等于把 800 变成第二个 900，同样的撞闸形态
 * 换个数字重来。只进读数、不进退出码。与 R5 侧那份同数（账 `r5-proximity-lines`
 * 组内必须同数，只改一把 = 两边提醒时机脱钩）。
 */
const PROXIMITY_WARN_LINES = 800;

/**
 * **推荐规模 / 棘轮触发线**：与 R5 同数（账 `r5-recommended-lines` 组内必须同数）。
 * 基线已超过此值的脚本 / 工具文件被本次改动改大即拦（不得增长）；触碰但没改长只出收缩建议读数。
 */
const R5_RECOMMENDED_LINES = 500;

/** 收缩建议台阶：与 R5 侧同数，只进读数、不进退码。 */
const R5_SHRINK_STEP = 30;

/** **新建文件目标值**：基线不存在的新脚本 / 新工具文件须 ≤ 此值（账 `new-file-target-lines` 组内必须同数）。 */
const NEW_FILE_MAX_LINES = 500;

/**
 * 扫描面：判据与入口自己住的两层。扩展名按层分 ——
 * `scripts/` 是 Node 工具脚本区（`.cjs`/`.mjs`），`tools/` 是 Windows 双击入口区（`.ps1`）。
 */
const SCAN_ROOTS = [
  { dir: "scripts", ext: /\.(?:cjs|mjs)$/ },
  { dir: "tools", ext: /\.ps1$/ },
];

/**
 * 根级配置文件名（ISSUE #4612）：只认仓库根这一层的 `*.config.{ts,js,mjs,cjs}`，
 * 首字符须是字母/数字（不收 `.config.ts` 这类隐藏形态）。子目录里的同名形态
 * 不在面内 —— 那些目录已有各自的层管着。
 */
const ROOT_CONFIG_RE = /^[A-Za-z0-9][\w.-]*\.config\.(?:ts|js|mjs|cjs)$/;

/** 读数里的扫描面标签（两处同用一份，别各拼各的）。 */
const SCAN_LABEL = [...SCAN_ROOTS.map((s) => `${s.dir}/**`), "根级 *.config.*"].join(" + ");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") {
      continue;
    }
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(abs, out);
    } else {
      out.push(abs);
    }
  }
  return out;
}

/** 行数口径与 R5 逐字同形：按 `utf8` 读入后数 `split("\n")`。 */
function countLines(abs) {
  return fs.readFileSync(abs, "utf8").split("\n").length;
}

/** 仓库相对路径（正斜杠），与基线里记的键同一口径。 */
function relOf(abs) {
  return path.relative(ROOT, abs).split(path.sep).join("/");
}

function collect() {
  /** @type {Map<string, number>} */
  const oversized = new Map();
  /** @type {Map<string, number>} */
  const near = new Map();
  let scanned = 0;
  for (const { dir, ext } of SCAN_ROOTS) {
    const base = path.join(ROOT, dir);
    if (!fs.existsSync(base)) {
      continue;
    }
    for (const abs of walk(base)) {
      const rel = relOf(abs);
      if (!ext.test(rel)) {
        continue;
      }
      scanned += 1;
      const lines = countLines(abs);
      if (lines > SPLIT_HINT_LINES) {
        oversized.set(rel, lines);
      } else if (lines >= PROXIMITY_WARN_LINES) {
        near.set(rel, lines);
      }
    }
  }
  /* 根级配置：只列根层（不递归），命中扩展名即入面。键用文件名本身 ——
   * 它就是仓库相对路径（`vitest.config.ts`），与目录扫描那两层的键同一口径。 */
  for (const name of discernRoots(ROOT)) {
    if (!ROOT_CONFIG_RE.test(name)) {
      continue;
    }
    scanned += 1;
    const lines = countLines(path.join(ROOT, name));
    if (lines > SPLIT_HINT_LINES) {
      oversized.set(name, lines);
    } else if (lines >= PROXIMITY_WARN_LINES) {
      near.set(name, lines);
    }
  }
  return { oversized, near, scanned };
}

function main() {
  if (STAGED && !REPORT_ONLY) {
    /* 根级配置按**文件名**进根清单：discernRoots() 返回的根级文件名，由
     * isUnderAny() 的 `rel === root` 接住（与 ci-incremental-gates 同一用法）——
     * 只改 `vitest.config.ts` 这类根文件的提交，不能被「未触及扫描面」跳过。 */
    const rootConfigs = discernRoots(ROOT).filter((name) => ROOT_CONFIG_RE.test(name));
    skipUnlessStagedTouches({
      roots: [...SCAN_ROOTS.map((r) => r.dir), ...rootConfigs],
      tag: "[infra-size]",
    });
  }

  const { oversized, near, scanned } = collect();

  /** 提醒清单的作用域：暂存档只念**本次触碰**的文件 —— 仓库里常年住着十几个
   * 800+ 的文件（#3473 当场盘点），全量照念等于每次提交刷一面墙，
   * 教人把提醒读成背景噪声；全量档（`--report` / 平台侧）才是规划全景。 */
  let scopeNote;
  let nearList = [...near.entries()];
  if (STAGED && !REPORT_ONLY) {
    /* skipUnlessStagedTouches 在前面已经对「git 读不到」退过 2，这里理应拿得到；
     * 万一还是 null，宁可退回全量清单（吵但不哑）—— 提醒读数静默消失
     * 正是这一格要防的形态。 */
    const staged = readStagedPaths(ROOT);
    if (staged) {
      const stagedSet = new Set(staged);
      nearList = nearList.filter(([rel]) => stagedSet.has(rel));
      scopeNote = "本次暂存触碰的文件";
    }
  }

  if (REPORT_ONLY) {
    console.log(
      `[infra-size] 扫描 ${SCAN_LABEL}：${scanned} 个文件，超 ${SPLIT_HINT_LINES} 行 ${oversized.size} 个`,
    );
    for (const [rel, lines] of [...oversized.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(lines).padStart(6)}  ${rel}`);
    }
    for (const line of renderProximityLines({
      tag: "[infra-size]",
      near: nearList,
      warnAt: PROXIMITY_WARN_LINES,
      hardAt: SPLIT_HINT_LINES,
    })) {
      console.log(line);
    }
    return 0;
  }

  console.log(
    `[infra-size] 扫描 ${SCAN_LABEL}：${scanned} 个文件，超 ${SPLIT_HINT_LINES} 行的文件 ${oversized.size} 个`,
  );
  for (const line of renderProximityLines({
    tag: "[infra-size]",
    near: nearList,
    warnAt: PROXIMITY_WARN_LINES,
    hardAt: SPLIT_HINT_LINES,
    scopeNote,
  })) {
    console.log(line);
  }
  /* 新代码目标值 / 存量增长棘轮（改动面）：基线取自 git 合并基线，无账本；
   * 取不到基线（非 git / 沙箱无 origin）时同 R5 一样跳过、不误伤。 */
  const sizeBase = resolveBaseRef(ROOT);
  const acceptInfra = (rel) =>
    SCAN_ROOTS.some(({ dir, ext }) => rel.startsWith(`${dir}/`) && ext.test(rel));
  const ratchet =
    sizeBase === null
      ? null
      : judgeTouchedFiles({
          base: sizeBase,
          pathspecs: SCAN_ROOTS.map((r) => r.dir),
          recommended: R5_RECOMMENDED_LINES,
          shrinkStep: R5_SHRINK_STEP,
          accept: acceptInfra,
          readText: (rel) => {
            try {
              return fs.readFileSync(path.join(ROOT, rel), "utf8");
            } catch (error) {
              if (error?.code === "ENOENT") {
                return null;
              }
              throw error;
            }
          },
          root: ROOT,
        });
  const newFiles =
    sizeBase === null
      ? null
      : addedFilesOverLimit(
          sizeBase,
          SCAN_ROOTS.map((r) => r.dir),
          NEW_FILE_MAX_LINES,
          acceptInfra,
          ROOT,
        );
  const ratchetViolations = ratchet?.violations ?? [];
  const newFileViolations = newFiles ?? [];
  for (const r of ratchet?.readings ?? []) {
    console.log(
      `  · 棘轮读数 ${r.rel}（基线 ${r.was} 行 > 推荐 ${R5_RECOMMENDED_LINES}，本次 ${r.now} 行；建议收到 ≤ ${r.suggest} 行）`,
    );
  }
  if (oversized.size === 0 && ratchetViolations.length === 0 && newFileViolations.length === 0) {
    console.log("[infra-size] OK");
    return 0;
  }

  if (oversized.size > 0) {
    console.error(
      `[infra-size] 阻断：${oversized.size} 个文件超过 ${SPLIT_HINT_LINES} 行。这一层是**被执行的那部分代码** —— 它长到读不动时的表现是「这条判据恒绿」，不是报错（规范 §12.6 R5 / §12.13）。`,
    );
    for (const [rel, lines] of [...oversized.entries()].sort((a, b) => b[1] - a[1])) {
      console.error(`  · ${rel}（${lines} 行）`);
    }
    console.error(
      "  出口只有一个：拆（按职责拆成模块，或把声明层与机制层分开）。存量已清零、无基线可登记。",
    );
  }
  if (ratchetViolations.length > 0) {
    console.error(
      `[infra-size] 阻断：${ratchetViolations.length} 个基线超过 ${R5_RECOMMENDED_LINES} 行的文件被改大（不得增长；规范 §12.6 R5 / 第 19 章 §19.2）。`,
    );
    for (const v of ratchetViolations) {
      console.error(
        `  · ${v.rel}（基线 ${v.was} 行 > 推荐 ${R5_RECOMMENDED_LINES}，当前 ${v.now} 行；建议收到 ≤ ${v.suggest} 行）`,
      );
    }
  }
  if (newFileViolations.length > 0) {
    console.error(
      `[infra-size] 阻断：${newFileViolations.length} 个新建文件超过目标值 ${NEW_FILE_MAX_LINES} 行（规范 §12.6 R5 / 第 19 章 §19.2）。`,
    );
    for (const f of newFileViolations) {
      console.error(`  · ${f.rel}（${f.lines} 行）`);
    }
  }
  return 1;
}

if (require.main === module) {
  process.exit(main());
}
