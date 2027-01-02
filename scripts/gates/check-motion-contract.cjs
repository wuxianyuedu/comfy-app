#!/usr/bin/env node
/**
 * **动效也是设计系统的一维：时长走挡位、缓动走词汇、过渡属性有白名单。**
 *
 * ## 治的形态（ISSUE #5827 / #5828）
 *
 * 本仓的配色、字号、圆角、层级（z）、间距、视觉主次都各有单一来源与执行者，
 * 唯独**动效**只有一份「实测到的词汇」（`docs/DESIGN.md §Motion`），不是契约。
 * 于是每个调用点自己挑一个数，量出来是这样（2026-12-03，`src/**` 的 `.ts/.tsx/.css`）：
 *
 *   · 时长 6 种值：`100`×12 / `150`×6 / `200`×6 / `300`×5 / `700`×1 / `1000`×1，
 *     没有挡位表；>500ms 的两处（进度条填充）是**正当角色**，但没有登记，
 *     下一个人照抄 `duration-1000` 时没人拦得住；
 *   · 缓动 4 种 + 3 处一次性 `cubic-bezier(0.22,1,0.36,1)`（配 `duration-[0.35s]`
 *     的任意值写法），后者是上游 base-ui 的既定观感 —— 该留，但要有人认领；
 *   · `transition-all` 19 处 / 18 份文件，其中 9 份是 `src/components/ui/**`
 *     （shadcn 基线原样），10 份在业务侧 —— 前者改它会让下次同步上游冲突，
 *     后者多数可以收成显式属性。
 *
 * ## 判据（四条）
 *
 * ① **时长挡位**：`duration-*` 的值必须落在 `0 / 100 / 150 / 200 / 300 / 500`（ms）。
 *    档外值（含 `duration-[0.35s]` 这种任意写法）不是不许用 —— 是**必须登记角色**
 *    （`.motion-contract.json` 的 `durations`），且要写出「为什么这个动作需要更长」。
 *    **反向也判**：登记了却一处都不剩（有豁免权、没有实物）⇒ 红。
 * ② **缓动词汇**：`ease-out` / `ease-in` / `ease-in-out` / `linear` 之外的曲线
 *    （`cubic-bezier(...)` 字面量、`ease-[...]`）必须登记；登记要写出它是什么曲线的替身。
 * ③ **弹性缓动硬 0**：`animate-bounce`、以及任一控制点纵坐标 > 1 的 `cubic-bezier`
 *    （overshoot / elastic / back）出现即阻断 —— 它不是「活泼」，它让每一次状态切换
 *    都在回弹，与「安静的工具界面」这个产品定位相反（`docs/PRODUCT.md` 五条原则）。
 * ④ **`transition-all` 计数棘轮**：每份文件不得超过登记值，只许降；新文件出现即红。
 *    `ui/**` 的九处按「上游基线」登记（why 写明），业务侧十处同样只许降。
 *
 * ## 边界（写清楚，别读成「都管了」）
 *
 * · **不判 `prefers-reduced-motion`**：`tests/reduced-motion-tiers.test.ts` 已经在管
 *   那个三档（规范 06 §6.7），别两处各判一遍。
 * · **不判「动画挂在 layout 属性上」**：那一批（`ui/progress.tsx`、`ui/sidebar.tsx`、
 *   `ui/navigation-menu.tsx`、`canvas/RgthreeBodies.tsx`）已由规范 02 §2.7 逐条记账，
 *   要修是另一刀，静态正则判不出「这条 transition 的触发是不是几何变化」。
 * · **不判「这个动效该不该有」**：那是设计判断（§3.17.4 的边界），判据只保证
 *   「已有的每一次过渡，参数都来自同一张表」。
 * · **不判 `animate-*` 的其它分支**（`animate-pulse` / `animate-spin` 各有归属：
 *   P3 管视图自写加载态，reduced-motion 用例管循环降级）。
 *
 * ## 三态
 *
 * 命中 ⇒ 退 1；干净 ⇒ 退 0；登记表读不到 / 解析不了 / `--update` 想抬计数或想代写 why ⇒ 退 2。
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
const TAG = "[motion-contract]";

const CONTRACT_PATH = path.join(__dirname, ".motion-contract.json");
const SCAN_ROOT = path.join(ROOT, "src");
const SKIP_FILE_RE = /\.(?:test|spec|stories)\.tsx?$/;

/** 时长挡位（ms）。0 表示「瞬时」（`duration-0`），用于关掉某条过渡。 */
const DURATION_STEPS = [0, 100, 150, 200, 300, 500];

/** 具名缓动词汇（Tailwind 的四个 `ease-*`）。 */
const EASING_VOCAB = ["ease-out", "ease-in", "ease-in-out", "linear"];

/** `duration-150` / `duration-[0.35s]` / `duration-[350ms]` 三种写法都认。 */
const DURATION_RE =
  /(?<![\w-])duration-(?:\[(?<arb>\d*\.?\d+)(?<unit>ms|s)?\]|(?<plain>\d+))(?![\w[])/gu;

/** `transition-all` 的计数面。 */
const TRANSITION_ALL_RE = /(?<![\w-])transition-all(?![\w-])/g;

/** 任意 `cubic-bezier(...)`（Tailwind 的 `ease-[cubic-bezier(…)]` 与 CSS 里的都算）。 */
const CUBIC_RE =
  /cubic-bezier\(\s*(?<x1>[-\d.]+)\s*,\s*(?<y1>[-\d.]+)\s*,\s*(?<x2>[-\d.]+)\s*,\s*(?<y2>[-\d.]+)\s*\)/g;

/** 弹性/回弹：`animate-bounce` 与 `animate-[bounce…]`。 */
const BOUNCE_RE = /(?<![\w-])animate-(?:bounce|\[bounce[^\]]*\])/g;

/**
 * 仓库相对路径（正斜杠；日志与登记表都用这一种写法）。
 * @param {string} abs
 * @returns {string}
 */
function relOf(abs) {
  return path.relative(ROOT, abs).split(path.sep).join("/");
}

/**
 * 一个 `duration-*` 匹配 → 毫秒数（解析不出时回 `null`，不静默当 0）。
 *
 * @param {RegExpExecArray} match `DURATION_RE` 的匹配结果（命名组 arb / unit / plain）
 * @returns {number | null}
 */
function durationMsOf(match) {
  const { arb, plain, unit } = match.groups ?? {};
  if (typeof plain === "string") {
    return Number(plain);
  }
  if (typeof arb !== "string") {
    return null;
  }
  const value = Number(arb);
  if (!Number.isFinite(value)) {
    return null;
  }
  return unit === "s" ? Math.round(value * 1000) : Math.round(value);
}

/**
 * `cubic-bezier` 的四个参数 → 是否 overshoot（控制点纵坐标出 [0,1] 就是回弹曲线）。
 *
 * @param {string[]} points 四个捕获到的数字字符串
 * @returns {boolean}
 */
function isOvershoot(points) {
  const y1 = Number(points[1]);
  const y2 = Number(points[3]);
  return y1 > 1 || y2 > 1 || y1 < 0 || y2 < 0;
}

/**
 * 一份源码文本 → 四类命中（**纯函数**，用例直接喂字符串跑它）。
 *
 * @param {string} code 已剥注释的源码
 * @returns {{
 *   durations: Array<{ value: number, token: string, line: number }>,
 *   curves: Array<{ token: string, overshoot: boolean, line: number }>,
 *   bounces: Array<{ token: string, line: number }>,
 *   transitionAll: number
 * }}
 */
function scanMotion(code) {
  /** @type {Array<{ value: number, token: string, line: number }>} */
  const durations = [];
  /** @type {Array<{ token: string, overshoot: boolean, line: number }>} */
  const curves = [];
  /** @type {Array<{ token: string, line: number }>} */
  const bounces = [];
  let transitionAll = 0;

  code.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(DURATION_RE)) {
      const value = durationMsOf(match);
      if (value !== null) {
        durations.push({ value, token: match[0], line: index + 1 });
      }
    }
    for (const match of line.matchAll(CUBIC_RE)) {
      const { x1, x2, y1, y2 } = match.groups ?? {};
      const points = [x1 ?? "0", y1 ?? "0", x2 ?? "0", y2 ?? "0"];
      curves.push({
        token: match[0].replaceAll(/\s+/g, ""),
        overshoot: isOvershoot(points),
        line: index + 1,
      });
    }
    for (const match of line.matchAll(BOUNCE_RE)) {
      bounces.push({ token: match[0], line: index + 1 });
    }
    const all = line.match(TRANSITION_ALL_RE);
    if (all) {
      transitionAll += all.length;
    }
  });

  return { durations, curves, bounces, transitionAll };
}

/**
 * 登记 ⇄ 实测的双向比对（**纯函数**）。
 *
 * @param {{
 *   durations: Record<string, Record<string, string>>,
 *   easings: Record<string, Record<string, string>>,
 *   transitionAll: Record<string, number>
 * }} contract 登记表
 * @param {Map<string, { durations: Map<number, string[]>, curves: Map<string, string[]>, transitionAll: number }>} measured 实测
 * @returns {{ hard: string[], unregistered: string[], over: string[], dead: string[], fresh: string[] }}
 */
function compareContract(contract, measured) {
  /** @type {string[]} */
  const hard = [];
  /** @type {string[]} */
  const unregistered = [];
  /** @type {string[]} */
  const over = [];
  /** @type {string[]} */
  const dead = [];
  /** @type {string[]} */
  const fresh = [];

  for (const [rel, hit] of measured) {
    const registeredDurations = contract.durations[rel] ?? {};
    for (const [ms, tokens] of hit.durations) {
      if (DURATION_STEPS.includes(ms)) {
        continue;
      }
      if (typeof registeredDurations[String(ms)] !== "string") {
        unregistered.push(
          `${rel}  ${tokens.join(" / ")}（${ms}ms）不在挡位 ${DURATION_STEPS.join("/")} 上，也没有登记角色`,
        );
      }
    }
    const registeredCurves = contract.easings[rel] ?? {};
    for (const [curve, tokens] of hit.curves) {
      if (typeof registeredCurves[curve] !== "string") {
        unregistered.push(
          `${rel}  ${tokens[0]} 是一次性曲线（具名词汇只有 ${EASING_VOCAB.join(" / ")}），没有登记`,
        );
      }
    }
    const budget = contract.transitionAll[rel];
    if (typeof budget !== "number") {
      if (hit.transitionAll > 0) {
        fresh.push(`${rel}  ${hit.transitionAll} 处 transition-all 没有登记（新文件或旧条目被删）`);
      }
    } else if (hit.transitionAll > budget) {
      over.push(`${rel}  ${hit.transitionAll} 处 > 登记 ${budget} 处（棘轮只许降）`);
    }
  }

  /* 反向：登记了却没人用 —— 有豁免权、没有实物，下一个人会照着它写。 */
  for (const [rel, values] of Object.entries(contract.durations)) {
    const seen = measured.get(rel)?.durations ?? new Map();
    for (const ms of Object.keys(values)) {
      if (!seen.has(Number(ms))) {
        dead.push(`${rel}  登记了 ${ms}ms 的角色，但源码里已经没有这个时长`);
      }
    }
  }
  for (const [rel, values] of Object.entries(contract.easings)) {
    const seen = measured.get(rel)?.curves ?? new Map();
    for (const curve of Object.keys(values)) {
      if (!seen.has(curve)) {
        dead.push(`${rel}  登记了曲线 ${curve}，但源码里已经没有它`);
      }
    }
  }
  for (const [rel, budget] of Object.entries(contract.transitionAll)) {
    const count = measured.get(rel)?.transitionAll ?? 0;
    if (count === 0) {
      dead.push(`${rel}  登记 ${budget} 处 transition-all，但源码里一处都不剩`);
    }
  }

  return { hard, unregistered, over, dead, fresh };
}

function readContract() {
  if (!fs.existsSync(CONTRACT_PATH)) {
    console.error(`${TAG} 读不到登记表 ${relOf(CONTRACT_PATH)} —— exit 2（不冒充干净）。`);
    process.exit(2);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(CONTRACT_PATH, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : "parse error";
    console.error(`${TAG} 登记表不是合法 JSON（${message}）—— exit 2。`);
    process.exit(2);
  }
  const ok =
    parsed &&
    typeof parsed.durations === "object" &&
    typeof parsed.easings === "object" &&
    typeof parsed.transitionAll === "object";
  if (!ok) {
    console.error(
      `${TAG} 登记表缺少 durations / easings / transitionAll 三段 —— exit 2（不冒充干净）。`,
    );
    process.exit(2);
  }
  return parsed;
}

function collectFiles() {
  /** @type {string[]} */
  const out = [];
  for (const abs of walkForScan(SCAN_ROOT, /\.(?:ts|tsx|css)$/)) {
    if (SKIP_FILE_RE.test(abs)) {
      continue;
    }
    out.push(abs);
  }
  return out;
}

/**
 * `--update` 只碰 `transitionAll`（**纯函数**）：计数只许降；新增任何条目都要拒绝 ——
 * 时长与曲线的登记必须人工写 `why`，脚本代写等于把「角色」降级成「数字」。
 *
 * @param {Record<string, number>} previous 旧登记
 * @param {Map<string, { transitionAll: number }>} measured 实测
 * @returns {{ next: Record<string, number>, refused: string[] }}
 */
function mergeTransitionAll(previous, measured) {
  /** @type {Record<string, number>} */
  const next = {};
  /** @type {string[]} */
  const refused = [];
  for (const [rel, hit] of measured) {
    const before = previous[rel];
    if (typeof before !== "number") {
      if (hit.transitionAll > 0) {
        refused.push(
          `${rel} 新出现 ${hit.transitionAll} 处 transition-all —— 先改代码（写成 transition-colors / -opacity / -transform），` +
            "确实要留就在 .motion-contract.json 里手工登记并写 why，不要用 --update 代写。",
        );
      }
      continue;
    }
    if (hit.transitionAll > before) {
      refused.push(
        `${rel} 从 ${before} 涨到 ${hit.transitionAll} —— 棘轮只许降：先改代码（显式属性），不要用 --update 把新命中记成存量。`,
      );
    }
    next[rel] =
      typeof before === "number" ? Math.min(before, hit.transitionAll) : hit.transitionAll;
  }
  return { next, refused };
}

function main() {
  const contract = readContract();
  const files = collectFiles();
  /** @type {Map<string, { durations: Map<number, string[]>, curves: Map<string, string[]>, transitionAll: number }>} */
  const measured = new Map();
  /** @type {string[]} */
  const hardHits = [];
  let vanished = 0;

  for (const abs of files) {
    const raw = readForScan(abs);
    if (raw === null) {
      vanished += 1;
      continue;
    }
    const rel = relOf(abs);
    const hit = scanMotion(stripComments(raw));
    for (const bounce of hit.bounces) {
      hardHits.push(`${rel}:${bounce.line}  ${bounce.token}（弹性缓动）`);
    }
    for (const curve of hit.curves) {
      if (curve.overshoot) {
        hardHits.push(`${rel}:${curve.line}  ${curve.token}（控制点出 [0,1] = 回弹）`);
      }
    }
    if (hit.durations.length === 0 && hit.curves.length === 0 && hit.transitionAll === 0) {
      continue;
    }
    /** @type {Map<number, string[]>} */
    const durations = new Map();
    for (const d of hit.durations) {
      const bucket = durations.get(d.value) ?? [];
      bucket.push(d.token);
      durations.set(d.value, bucket);
    }
    /** @type {Map<string, string[]>} */
    const curves = new Map();
    for (const c of hit.curves) {
      const bucket = curves.get(c.token) ?? [];
      bucket.push(c.token);
      curves.set(c.token, bucket);
    }
    measured.set(rel, { durations, curves, transitionAll: hit.transitionAll });
  }

  if (UPDATE) {
    const { next, refused } = mergeTransitionAll(contract.transitionAll, measured);
    for (const line of refused) {
      console.error(`${TAG} 拒绝 --update：${line}`);
    }
    if (refused.length > 0) {
      process.exit(2);
    }
    fs.writeFileSync(
      CONTRACT_PATH,
      `${JSON.stringify(
        {
          $comment: contract.$comment,
          durations: contract.durations,
          easings: contract.easings,
          transitionAll: next,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`${TAG} 已更新 transition-all 计数：${Object.keys(next).length} 份文件。`);
    return 0;
  }

  const { unregistered, over, dead, fresh } = compareContract(contract, measured);
  const items = [...hardHits, ...unregistered, ...fresh, ...over, ...dead];

  const tail = vanishedNote(vanished);
  let totalDuration = 0;
  let offStep = 0;
  for (const hit of measured.values()) {
    for (const [ms, tokens] of hit.durations) {
      totalDuration += tokens.length;
      if (!DURATION_STEPS.includes(ms)) {
        offStep += tokens.length;
      }
    }
  }
  const totalAll = [...measured.values()].reduce((sum, hit) => sum + hit.transitionAll, 0);

  if (REPORT_ONLY) {
    console.log(
      `${TAG} 扫描 ${files.length} 个业务源文件：时长 ${totalDuration} 处（档外 ${offStep} 处）、` +
        `自定义曲线 ${[...measured.values()].reduce((sum, hit) => sum + hit.curves.size, 0)} 份文件、` +
        `transition-all ${totalAll} 处 / ${Object.keys(contract.transitionAll).length} 份登记文件${tail}`,
    );
    console.log(items.length > 0 ? indentItems(items) : `${TAG} --report：0 处违规。`);
    return 0;
  }

  if (items.length > 0) {
    gateFail(TAG, items, {
      subject: "动效挡位 / 缓动词汇 / transition-all",
      hint:
        "时长只走 0/100/150/200/300/500 六档；超过 500ms 与一次性 cubic-bezier 都要在 " +
        "scripts/gates/.motion-contract.json 里登记角色（写清为什么这个动作需要它）。" +
        "过渡请写显式属性（transition-colors / -opacity / -transform），别用 transition-all。" +
        "口径见 docs/standards/03 §3.17。",
    });
    return 1;
  }

  gatePass(
    TAG,
    `扫描 ${files.length} 个业务源文件：时长 ${totalDuration} 处（档外 ${offStep} 处全部登记过角色）、` +
      `transition-all ${totalAll} 处（${Object.keys(contract.transitionAll).length} 份登记文件均未超限）${tail}`,
    { subject: "动效挡位 / 缓动词汇 / transition-all" },
  );
  return 0;
}

/* 被用例 require 时不执行判决：这几个纯函数就是它的可测面。 */
module.exports = {
  DURATION_STEPS,
  EASING_VOCAB,
  compareContract,
  durationMsOf,
  isOvershoot,
  mergeTransitionAll,
  scanMotion,
};

if (require.main === module) {
  process.exit(main());
}
