#!/usr/bin/env node
/**
 * **两件「AI 默认审美」的形态：渐变文字、绕过设计系统的调色板裸类。**
 *
 * ## 治的形态（ISSUE #5788 / #5789）
 *
 * 这一条是照着开源项目 `pbakaus/impeccable` 的做法补的：它把「好看」拆成一批
 * **确定性**的反模式判据（不打模型、不用 API key，退出码即结论），并强调
 * 「check against your design system」——颜色/字号/圆角必须来自你自己的 token，
 * 而不是框架的默认调色板。本仓的现状是：
 *
 * · 字面色值（`#hex` / `oklch()`）已被 `check-theme-colors.cjs` 收干净（豁免外 0 处）；
 * · 但 **Tailwind 调色板工具类**（`bg-slate-800` / `from-yellow-500/20` / `text-zinc-400`）
 *   走的是另一条编译路径 —— 不写 hex，也就没有任何判据看得见它。实测 26 份文件 112 处；
 *   其中大半是「类型色 / 终端 ANSI 色」这类**内容色**（规范 03 §3.6.1 的类型色例外），
 *   但混在里面的 `bg-slate-800` 就是「没走语义层」的漏网；
 * · 渐变文字（`bg-clip-text` + `text-transparent`）是 AI 生成落地页的头号 tell，
 *   本仓存量 0 —— 正好现在立判据，别等长出来再清。
 *
 * ## 判据（三条）
 *
 * ① **渐变文字**：`bg-clip-text` / `background-clip: text` 出现即阻断（硬 0）——
 *    它把文字的可读性交给背景，且在深浅两套主题下都难保证对比度；要强调就用
 *    字重/字号/`text-brand`，不用「彩虹字」。
 * ② **调色板裸类计数棘轮**：每份文件命中的调色板工具类数不得超过
 *    `scripts/gates/.design-slop-baseline.json` 里的登记值（未登记的文件按 0 判）。
 *    存量按文件冻结、**只许降**：`--update` 只会把计数写小（或删除已归零的条目），
 *    想借 `--update` 把新命中记成存量会被拒绝（exit 2）。
 * ③ **死条目**：登记的文件已不存在、或计数已归零 ⇒ 红（有豁免权、没有实物，
 *    下一个人会照着它写代码）。修法是 `--update` 清掉，不是留着。
 *
 * ## 边界（写清楚，别读成「都管了」）
 *
 * · **判不了「卡片套卡片」「一切内容等权」**：它们要看盒子几何与兄弟关系，
 *   静态正则判不出层级 —— 那两条属于评审清单（规范 03 §3.16）。
 * · **不判 `animate-pulse`**：`check-ui-primitives.cjs` 的 P3 已经在管（视图里
 *   自己写一份加载态脉冲），别两处各判一遍。
 * · **不判字面色值**：`check-theme-colors.cjs` 已经管到「豁免外 0 处」。
 *
 * ## 三态
 *
 * 命中 ⇒ 退 1；干净 ⇒ 退 0；登记表读不到 / 解析不了 / `--update` 想抬高计数 ⇒ 退 2。
 * `--report` 只出读数，不判失败。
 */
const fs = require("node:fs");
const path = require("node:path");

const { walkForScan, readForScan, vanishedNote } = require("./gate-scan-read.cjs");
const { gateFail, gatePass, indentItems } = require("../ci/ci-log.mjs");
const { stripComments } = require("../../tests/helpers/strip-comments.ts");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(scriptArgs());
const REPORT_ONLY = ARGS.has("--report");
const UPDATE = ARGS.has("--update");
const TAG = "[design-slop]";

const BASELINE_PATH = path.join(__dirname, ".design-slop-baseline.json");
const SCAN_ROOT = path.join(ROOT, "src");
const SKIP_FILE_RE = /\.(?:test|spec|stories)\.tsx?$/;

/** 调色板工具族：`bg|text|border|from|to|via|ring|stroke|fill` × Tailwind 默认色板 × 色阶。 */
const PALETTE_RE =
  /(?<![\w-])(?:bg|text|border|from|to|via|ring|stroke|fill)-(?:slate|zinc|gray|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950)\b/g;

/** 渐变文字两件套：任一出现即视为该形态。 */
const GRADIENT_TEXT_RES = [/bg-clip-text/g, /background-clip:\s*text/g];

/**
 * 仓库相对路径（正斜杠；日志与登记表都用这一种写法）。
 * @param {string} abs
 * @returns {string}
 */
function relOf(abs) {
  return path.relative(ROOT, abs).split(path.sep).join("/");
}

/**
 * 一份源码文本 → 两类命中（**纯函数**，用例直接喂字符串跑它）。
 *
 * @param {string} code 已剥注释的源码
 * @returns {{ palette: Array<{ token: string, line: number }>, gradientText: Array<{ token: string, line: number }> }}
 */
function scanSlop(code) {
  /** @type {Array<{ token: string, line: number }>} */
  const palette = [];
  /** @type {Array<{ token: string, line: number }>} */
  const gradientText = [];
  code.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(PALETTE_RE)) {
      palette.push({ token: match[0], line: index + 1 });
    }
    for (const re of GRADIENT_TEXT_RES) {
      const hits = line.match(re);
      if (hits) {
        for (let i = 0; i < hits.length; i += 1) {
          gradientText.push({ token: hits[i] ?? "", line: index + 1 });
        }
      }
    }
  });
  return { palette, gradientText };
}

/**
 * 计数与登记的比对（**纯函数**）。
 *
 * @param {Record<string, number>} registered 登记值（文件 → 上限）
 * @param {Map<string, number>} counts 本次实测（文件 → 计数）
 * @returns {{ over: string[], dead: string[], fresh: string[] }} 超限 / 死条目 / 新文件
 */
function compareBaseline(registered, counts) {
  const over = [];
  const fresh = [];
  for (const [rel, count] of counts) {
    const budget = registered[rel];
    if (typeof budget !== "number") {
      fresh.push(`${rel}  ${count} 处调色板裸类没有登记（新文件或旧条目被删）`);
      continue;
    }
    if (count > budget) {
      over.push(`${rel}  ${count} 处 > 登记 ${budget} 处（棘轮只许降）`);
    }
  }
  const dead = [];
  for (const rel of Object.keys(registered)) {
    const count = counts.get(rel) ?? 0;
    if (count === 0) {
      dead.push(`${rel}  登记 ${registered[rel]} 处，但源码里一处都不剩`);
    }
  }
  return { over, dead, fresh };
}

function readBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    if (UPDATE) {
      return { files: {} };
    }
    console.error(`${TAG} 读不到登记表 ${relOf(BASELINE_PATH)} —— exit 2（不冒充干净）。`);
    process.exit(2);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : "parse error";
    console.error(`${TAG} 登记表不是合法 JSON（${message}）—— exit 2。`);
    process.exit(2);
  }
  if (!parsed || typeof parsed.files !== "object" || parsed.files === null) {
    console.error(`${TAG} 登记表缺少 files 段 —— exit 2（不冒充干净）。`);
    process.exit(2);
  }
  return parsed;
}

function collectFiles() {
  /** @type {string[]} */
  const out = [];
  for (const abs of walkForScan(SCAN_ROOT, /\.(?:ts|tsx)$/)) {
    if (SKIP_FILE_RE.test(abs)) {
      continue;
    }
    out.push(abs);
  }
  return out;
}

/**
 * `--update` 的合并（**纯函数**）：只许降，涨了要拒绝并给出可读理由。
 *
 * 拆出来是因为「拒涨」这一支此前没人钉（台账 E5 的横切判据把这一族列进
 * `tests/ratchet-update-guards.test.ts` 的 `COVERED_LOCALLY`，指向同一份本地用例）——
 * 落盘那半在 `main()`，判决那半在这里，用例直接喂两组合成计数就能把它钉住。
 *
 * @param {Record<string, number>} previous 旧登记值
 * @param {Map<string, number>} counts 本次实测
 * @returns {{ next: Record<string, number>, raised: string[] }} 新登记值 + 拒涨理由（空 = 允许落盘）
 */
function mergeBaseline(previous, counts) {
  /** @type {Record<string, number>} */
  const next = {};
  /** @type {string[]} */
  const raised = [];
  for (const [rel, count] of counts) {
    const before = previous[rel];
    if (typeof before === "number" && count > before) {
      raised.push(
        `${rel} 从 ${before} 涨到 ${count} —— 棘轮只许降：先改代码（走语义 token），不要用 --update 把新命中记成存量。`,
      );
    }
    next[rel] = typeof before === "number" ? Math.min(before, count) : count;
  }
  return { next, raised };
}

function main() {
  const baseline = readBaseline();
  const files = collectFiles();
  /** @type {Map<string, number>} */
  const counts = new Map();
  /** @type {string[]} */
  const gradientSites = [];
  let vanished = 0;

  for (const abs of files) {
    const raw = readForScan(abs);
    if (raw === null) {
      vanished += 1;
      continue;
    }
    const rel = relOf(abs);
    const { palette, gradientText } = scanSlop(stripComments(raw));
    if (palette.length > 0) {
      counts.set(rel, palette.length);
    }
    for (const { token, line } of gradientText) {
      gradientSites.push(`${rel}:${line}  ${token}`);
    }
  }

  if (UPDATE) {
    const { next, raised } = mergeBaseline(baseline.files, counts);
    for (const line of raised) {
      console.error(`${TAG} 拒绝 --update：${line}`);
    }
    if (raised.length > 0) {
      process.exit(2);
    }
    fs.writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify(
        {
          note:
            "调色板裸类计数棘轮（ISSUE #5788）：每份文件的 Tailwind 默认色板工具类数，" +
            "只许降不许升；归零后条目由 --update 自动删除。改代码请走语义 token（docs/standards/03 §3.6）。",
          files: next,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`${TAG} 已更新登记表：${Object.keys(next).length} 份文件。`);
    return 0;
  }

  const { over, dead, fresh } = compareBaseline(baseline.files, counts);
  const items = [];
  for (const site of gradientSites) {
    items.push(`${site}  渐变文字（bg-clip-text / background-clip: text）`);
  }
  items.push(...fresh, ...over, ...dead);

  const tail = vanishedNote(vanished);
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);

  if (REPORT_ONLY) {
    console.log(
      `${TAG} 扫描 ${files.length} 个业务源文件：调色板裸类 ${total} 处 / ${counts.size} 份文件；` +
        `渐变文字 ${gradientSites.length} 处${tail}`,
    );
    console.log(items.length > 0 ? indentItems(items) : `${TAG} --report：0 处违规。`);
    return 0;
  }

  if (items.length > 0) {
    gateFail(TAG, items, {
      subject: "渐变文字 / 调色板裸类",
      hint:
        "颜色一律走语义 token（--color-*）；框架默认色板（slate/zinc/violet…）只允许在类型色与终端 ANSI 色里" +
        "按登记使用，且计数只许降。渐变文字请改实心色 + 字重/字号。口径见 docs/standards/03 §3.16。",
    });
    return 1;
  }

  gatePass(
    TAG,
    `扫描 ${files.length} 个业务源文件：渐变文字 0 处；调色板裸类 ${total} 处` +
      `（${counts.size} 份登记文件均未超限）${tail}`,
    { subject: "渐变文字 / 调色板裸类" },
  );
  return 0;
}

/* 被用例 require 时不执行判决：`scanSlop` / `compareBaseline` 就是它的可测面。 */
module.exports = { PALETTE_RE, compareBaseline, mergeBaseline, scanSlop };

if (require.main === module) {
  process.exit(main());
}
