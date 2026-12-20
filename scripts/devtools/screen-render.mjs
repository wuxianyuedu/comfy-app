#!/usr/bin/env node
/**
 * screen-render.mjs — 逐界面设计审计的**渲染态层**（`pnpm design:audit:render`，ISSUE #6134）。
 *
 * ## 它补的是哪一半
 *
 * 静态层（`pnpm design:audit`，`scripts/gates/screen-audit.cjs`）读的是**源码文本**：探针判的是
 * 「写了什么类名」。规范 03 §3.14.4 / §3.16.4 自己写明那一层读不出盒子几何与真实交互，
 * 于是「触控目标到底几像素」「Tab 走过去看不看得见环」「文字到底截没截」「对比度实测几比几」
 * 只能靠人手。本入口在真浏览器 + 真应用 + 真数据里把这几样量出来。
 *
 * ## 逐屏读五样
 *
 *   ① **axe 全规则**（复用已装的 `@axe-core/playwright`：含 WCAG 2.2 `target-size` 与带比值的
 *      `color-contrast`）—— 判据是它的，本工具不另写一套；
 *   ② **真焦点环**：真的按 Tab 走一遍，逐站比对聚焦前后的计算样式（页内探针见
 *      `screen-render-probes.mjs`）；
 *   ③ **真截断**：被裁掉而且确实放不下的文字，连同它有没有看全入口；
 *   ④ **实测命中区 + 页面级横向溢出**（读数，不是判据）；
 *   ⑤ **计算样式统计**（真实渲染出的字号 / 字重 / 文字色种数）。
 *
 * 外加每屏明暗两态各一张截图，落 `log/design-audit/shots/`。
 *
 * 另有两个**可选媒体档**（ISSUE #6168）：
 * `--forced-colors` 在 `forced-colors: active` 下读「图标 / 文字与有效底色同色（不可辨）」
 * 与「纯色块无边框无文字」的处数；`--reduced-motion` 在 `prefers-reduced-motion: reduce` 下
 * 读「仍在跑的 animation / transition」与「声明了非零时长的元素」。两档都只出候选与读数，
 * 不改变缺省的两个主题态。
 *
 * 另有 **视口矩阵档**（ISSUE #6167）：`--matrix` 在同一屏上逐档改视口
 * （1024×700 / 1280×800 / 1440×900 / 1920×1080），只读横向溢出与截断，不跑 Tab / axe /
 * 截图；输出「首个出问题的视口」。它是一次独立的读数，不与上面的主题 / 媒体档叠加。
 *
 * ## 口径（五条）
 *
 * · **候选不是判决**：与静态层同一条边界（规范 03 §3.16.4）。判级与取舍归人 / agent。
 * · **清单与静态层是同一份**：`screen-inventory.cjs` 派生出多少屏，这里就探多少屏。
 *   导航失败 ⇒ 那一屏点名并退 2，不读成「已审完」。
 * · **有几屏在运行期到不了**（要一次带镜头的运行数据、要「没有活跃项目」的状态、没有打开者）：
 *   不造数据、不动用户的库去凑 —— 它们在报告头尾各念一遍，**每次都看得见**。
 * · **判据只编排、不重判**：axe 管触控目标与对比度；起停应用三件套直接用 `screenshot.mjs` 的。
 * · **图与读数落本机**：`log/design-audit/**`（`/log/` 在 `.gitignore` 里）。
 *
 * ## 进项目的副作用
 *
 * 项目级视图（主页 / 画布 / 资源库 / 产出 / 成片）要先进入一个项目：本入口点「项目」屏的
 * **第一张项目卡**，与手点一次等价 —— 活跃项目会被切到它。本地库一个项目都没有时，缺省
 * **不写库**：那几屏点名「进不去」并退 2；带 `--seed-empty-project` 才经应用自己的
 * 「新建创作 → 命名 → 创建项目」流程建一个空项目（报告与读数里原样念出来）。
 *
 * ## 三态（与本仓读数器同一口径）
 *
 * `0` 报告已出、所有**可达**屏都探到（有没有发现不影响退码 —— 它是读数器，不是闸）
 * `1` 用法错（`--screen` 一个屏都没匹配上）
 * `2` 读数不完整（应用起不来 / 浏览器不可用 / 某个可达的屏导航失败）
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { resolveAppPort, resolveRepoRoot } from "../app-port.mjs";
import { checkBrowserReady, describeBrowserMissing } from "../../e2e/support/preflight-browser.mjs";
import { buildInventory } from "../gates/screen-inventory.cjs";
import { isAppUp, reapDevServer, startDevServer } from "./screenshot.mjs";
import { openScreen } from "./screen-render-nav.mjs";
import * as derive from "./screen-render-derive.mjs";
import * as probes from "./screen-render-probes.mjs";
import { runAxe } from "./screen-render-axe.mjs";
import { runMatrix } from "./screen-render-matrix.mjs";
import { probeMedia } from "./screen-render-media.mjs";
import { renderReport } from "./screen-render-report.mjs";
import { buildStates } from "./screen-render-states.mjs";
import {
  parseArgs,
  usage,
  walkFocus,
  mergeInto,
  emptyReading,
  noteFailure,
} from "./screen-render-parts.mjs";

export { DEFAULT_MAX_TABS } from "./screen-render-parts.mjs";
export { parseArgs, usage };

export { buildStates };

/**
 * 这几份形状的出处都在探针模块：页内函数序列化之后没有类型可言，形状由 JSDoc 钉。
 *
 * @typedef {import("./screen-render-derive.mjs").Candidate} Candidate
 * @typedef {import("./screen-render-probes.mjs").Census} Census
 * @typedef {import("./screen-render-derive.mjs").SmallTarget} SmallTarget
 */

/** Playwright 的页 / 浏览器：带上类型，`page.evaluate(probes.xxx)` 的返回形状就从探针函数推出来。 */
/**
 * @typedef {import("@playwright/test").Page} Page
 * @typedef {import("@playwright/test").Browser} Browser
 */

const TAG = "[design:render]";

/** 读数与截图的落点（相对仓库根）—— `/log/` 不进库。 */
export const OUTPUT_DIR = path.join("log", "design-audit");

/** 直接走路由的屏（没有 `[data-view]` 容器的那几个）。 */
const ROUTES = new Map([
  ["home", "/"],
  ["settings", "/settings"],
  ["uiKit", "/ui-kit"],
  ["workshop", "/workshop"],
]);

/** 项目级视图 → 项目页左侧列表里的名字（要先进一个项目）。 */
const PROJECT_VIEWS = new Map([
  ["project", "概览"],
  ["canvas", "画布"],
  ["library", "资源库"],
  ["outputs", "产出"],
  ["film", "成片"],
]);

/**
 * 侧栏按钮的可访问名与导航注册表的名字**不一样**的那几屏。
 *
 * 「项目」在侧栏上是**可折叠分组的标题**（点它只是展开 / 收起，不导航）；「所有项目」那一屏的
 * 入口是「项目」分组头行（ISSUE #6232）。读代码读出来的 —— 点错了也不报错，只是到不了。
 */
const NAV_LABELS = new Map([["works", "项目"]]);

/** 附属界面的打开动作。 */
/** @type {Map<string, "feedback" | "logs" | "messages" | "palette" | "video-queue">} */
const OPENERS = new Map([
  ["surface:command-palette", "palette"],
  ["surface:feedback", "feedback"],
  ["surface:logs", "logs"],
  ["surface:message-center", "messages"],
  /* 视频队列弹窗的入口在队列屏顶栏（ISSUE #6165）：先切到「队列」，再点「视频队列」。 */
  ["surface:video-queue", "video-queue"],
]);

/** 运行期到不了的屏：逐条写清为什么，不造数据去凑。 */
const DECLARED_UNREACHABLE = new Map([
  ["surface:agent-review", "要一次带镜头的 Agent 运行数据才会出现（本工具不造运行数据）"],
  ["surface:project-gate", "只在「没有活跃项目」时出现；不清用户的活跃项目去凑这一屏"],
]);

/**
 * 一屏怎么到、要哪一片归属的读数。
 *
 * @typedef {object} Plan
 * @property {string} id
 * @property {string} label
 * @property {string} kind
 * @property {"overlay" | "shell" | "view"} own 这一屏要的归属
 * @property {boolean} workspace 要不要先站在 /workspace 上
 * @property {string | null} route 直接路由
 * @property {string | null} hash 路由后的锚点（设置分区）
 * @property {string | null} navLabel 侧栏按钮的可访问名
 * @property {string | null} railLabel 项目页左侧列表里的名字
 * @property {null | "feedback" | "logs" | "messages" | "palette" | "video-queue"} open 浮层的打开动作
 * @property {string | null} unreachable 声明上到不了的原因
 */

/**
 * 视口矩阵的一行（只读横向溢出与截断；`error` 非空 = 这一档没读成，不是 0 处）。
 *
 * @typedef {object} MatrixRow
 * @property {number} width
 * @property {number} height
 * @property {number} overflowPx
 * @property {number} truncated
 * @property {string | null} error
 */

/**
 * 一屏的读数。
 *
 * @typedef {object} Reading
 * @property {string} id
 * @property {string} label
 * @property {string} kind
 * @property {"probed" | "unreachable" | "failed"} status
 * @property {string | null} reason 没探到的原因
 * @property {string | null} partial 第二态没跑完时记下的原因（第一态的读数仍有效）
 * @property {string[]} themes 探过的主题
 * @property {string[]} states 探过的状态（dark / light / forced-colors / reduced-motion）
 * @property {null | { colorOnlyBlocks: number, icons: number, indistinguishable: number, media: boolean, text: number }} forcedColors
 *   高对比度档的读数（没跑这一档 = null）
 * @property {null | {
 *   animations: number, declared: number, media: boolean, running: number,
 *   top: Array<{ duration: number, kind: string, path: string, property: string, region: string }>,
 *   transitions: number
 * }} reducedMotion 减少动效档的读数（没跑这一档 = null）
 * @property {null | {
 *   sizes: Array<{ width: number, height: number }>,
 *   rows: MatrixRow[],
 *   overflowFirst: MatrixRow | null,
 *   truncatedFirst: MatrixRow | null
 * }} matrix 视口矩阵档的读数（没跑这一档 = null）
 * @property {Candidate[]} own 这一屏自己的候选
 * @property {Candidate[]} shell 落在外壳上的候选（跨屏归并用）
 * @property {SmallTarget[]} smallTargets 实测命中区低于底线（读数）
 * @property {Census["page"] | null} page
 * @property {Census["scrollers"]} scrollers
 * @property {ReturnType<typeof derive.deriveStyleStats> | null} style
 * @property {{ framesSkipped: number, stops: number } | null} tabs
 * @property {Record<string, string>} shots 截图落点（主题 → 路径）
 */

/**
 * 解析命令行。纯函数（不碰文件系统、不起进程）⇒ 可单测。
 *
 * @param {string[]} argv
 */

/**
 * 界面 id → 文件名片段（`settings:appearance` → `settings-appearance`）。
 *
 * @param {string} id
 */
export function slugFor(id) {
  return id.replaceAll(/[^\w-]+/gu, "-").replaceAll(/^-+|-+$/gu, "") || "screen";
}

/**
 * 这一屏怎么到。纯函数。
 *
 * @param {{ id: string, kind: string, label: string }} screen
 * @returns {Plan}
 */
export function planFor(screen) {
  const route = ROUTES.get(screen.id) ?? null;
  const section = screen.id.startsWith("settings:") ? screen.id.slice("settings:".length) : null;
  const open = OPENERS.get(screen.id) ?? null;
  const railLabel = PROJECT_VIEWS.get(screen.id) ?? null;
  const declared = DECLARED_UNREACHABLE.has(screen.id);
  return {
    hash: section === null ? null : `settings-${section}`,
    id: screen.id,
    kind: screen.kind,
    label: screen.label,
    /* 到达方式恰一种：路由 / 设置分区锚点 / 项目左侧列表 / 浮层打开动作 / 侧栏 / 外壳 /
     * 运行期到不了 —— 逐个排除，最后剩下的才走侧栏。项目级视图不在侧栏上
     * （它在项目页的左侧列表里）；声明为到不了的不配到达方式（配了也没人走）。 */
    navLabel:
      route === null && section === null && open === null && railLabel === null && declared !== true
        ? screen.id === "surface:shell"
          ? null
          : (NAV_LABELS.get(screen.id) ?? screen.label)
        : null,
    open,
    own: open === null ? (screen.id === "surface:shell" ? "shell" : "view") : "overlay",
    railLabel,
    route: route ?? (section === null ? null : "/settings"),
    unreachable: declared ? (DECLARED_UNREACHABLE.get(screen.id) ?? "") : null,
    workspace: route === null && section === null,
  };
}
/**
 * 按名字挑屏（id 精确，或中文名包含）。
 *
 * @param {Array<{ id: string, kind: string, label: string }>} screens
 * @param {string | null} wanted
 */
export function selectScreens(screens, wanted) {
  if (!wanted) {
    return screens;
  }
  return screens.filter(
    (screen) => screen.id === wanted || screen.label.includes(wanted) || screen.kind === wanted,
  );
}

/**
 * 读一屏：截图 → axe → （第一态）普查、派生与走 Tab。
 *
 * 第二态只重跑会随主题变的那一样（axe 的对比度）；几何与焦点跟主题无关，不重跑。
 *
 * @param {Page} page
 * @param {Plan} plan
 * @param {{ forcedColors: boolean, full: boolean, maxTabs: number, reducedMotion: boolean, root: string, shots: boolean, state: string, theme: string }} options
 * @returns {Promise<Omit<Reading, "id" | "kind" | "label">>}
 */
async function probeScreen(page, plan, options) {
  /** @type {Omit<Reading, "id" | "kind" | "label">} */
  const reading = {
    forcedColors: null,
    matrix: null,
    own: [],
    page: null,
    partial: null,
    reason: null,
    reducedMotion: null,
    scrollers: [],
    shots: {},
    shell: [],
    smallTargets: [],
    states: [options.state],
    status: "probed",
    style: null,
    tabs: null,
    themes: [options.theme],
  };
  if (options.shots) {
    const shot = path.resolve(
      options.root,
      OUTPUT_DIR,
      "shots",
      `${slugFor(plan.id)}-${options.state}.png`,
    );
    fs.mkdirSync(path.dirname(shot), { recursive: true });
    await page.screenshot({ path: shot });
    reading.shots[options.state] = path.relative(options.root, shot).split(path.sep).join("/");
  }
  const findings = options.reducedMotion ? [] : await runAxe(page, options.theme);
  const media = await probeMedia(page, {
    forcedColors: options.forcedColors,
    reducedMotion: options.reducedMotion,
  });
  findings.push(...media.findings);
  reading.forcedColors = media.forcedColors;
  reading.reducedMotion = media.reducedMotion;
  if (options.full) {
    const census = await page.evaluate(probes.censusDom);
    const tabs = await walkFocus(page, options.maxTabs, {
      shotsDir: options.shots ? path.resolve(options.root, OUTPUT_DIR, "shots") : null,
      slug: slugFor(plan.id),
    });
    findings.push(
      ...derive.deriveTruncated(census),
      ...derive.deriveSiblingSpacing(census).candidates,
      ...derive.deriveNearAlignment(census).candidates,
      ...tabs.candidates,
    );
    if (census === null) {
      /* 页内助手没进文档（addInitScript 没生效）：几何 / 样式那几样读不到 —— 点名，不静默留空。 */
      reading.partial = "页内助手没装上：命中区 / 截断 / 样式读数缺失";
    } else {
      reading.smallTargets = derive.deriveSmallTargets(census);
      reading.page = census.page;
      reading.scrollers = census.scrollers;
      reading.style = derive.deriveStyleStats(census);
    }
    reading.tabs = { framesSkipped: tabs.framesSkipped, stops: tabs.stops };
  }
  const parts = derive.splitByRegion(findings, plan.own);
  /* 落在别的归属上的（比如视图屏上意外开着的浮层）不丢：并进这一屏自己的，交给人看。 */
  reading.own = [...parts.own, ...parts.other];
  reading.shell = parts.shell;
  return reading;
}

/**
 * 在某状态的浏览器页上跑一屏：开屏 → 失败记账或探针读数 → 合并进 byId。
 * 声明上到不了的屏直接跳过（调用方已落 unreachable 读数）。
 *
 * @param {{
 *   page: Page,
 *   plan: Plan,
 *   state: ReturnType<typeof buildStates>[number],
 *   args: ReturnType<typeof parseArgs>,
 *   env: { onSeed?: (name: string) => void, origin: string, root: string },
 *   byId: Map<string, Reading>,
 * }} p 上下文
 */
async function probePlanForState({ page, plan, state, args, env, byId }) {
  if (plan.unreachable !== null) {
    return;
  }
  const full = state.full;
  try {
    const opened = await openScreen(page, env.origin, plan, args.settleMs, {
      seed: args.seedEmptyProject,
    });
    if (opened.ok && opened.seeded !== undefined) {
      env.onSeed?.(opened.seeded);
    }
    if (!opened.ok) {
      noteFailure(byId, plan, state.label, opened.reason, full);
      return;
    }
    const reading = await probeScreen(page, plan, {
      forcedColors: state.forcedColors,
      full,
      maxTabs: args.maxTabs,
      reducedMotion: state.reducedMotion,
      root: env.root,
      shots: args.shots,
      state: state.label,
      theme: state.theme,
    });
    const existing = byId.get(plan.id);
    if (existing) {
      mergeInto(existing, reading);
    } else {
      byId.set(plan.id, { ...reading, id: plan.id, kind: plan.kind, label: plan.label });
    }
  } catch (error) {
    noteFailure(
      byId,
      plan,
      state.label,
      error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error),
      full,
    );
  }
}

/**
 * 逐状态、逐屏跑。声明的「运行期到不了」不进浏览器，直接落一条带原因的读数。
 *
 * 一个状态开一个浏览器上下文（页内助手随 `addInitScript` 进每一个新文档 —— `goto` 会换文档，
 * 装一次不够）；几何与焦点跟主题无关，只在第一态读；axe 的对比度随主题变，两态都跑。
 * 另外两档（`--forced-colors` / `--reduced-motion`）只跑各自的媒体读数与 axe / 截图。
 *
 * @param {Browser} browser
 * @param {Plan[]} plans
 * @param {{ onSeed?: (name: string) => void, origin: string, root: string }} env
 *   `onSeed`：本次按 `--seed-empty-project` 建了空项目时被调一次
 * @param {ReturnType<typeof parseArgs>} args
 * @returns {Promise<Reading[]>}
 */
async function runAll(browser, plans, env, args) {
  const states = buildStates(args);
  /** @type {Map<string, Reading>} */
  const byId = new Map();
  for (const plan of plans) {
    if (plan.unreachable !== null) {
      byId.set(plan.id, emptyReading(plan, "unreachable", plan.unreachable));
    }
  }
  for (const state of states) {
    // oxlint-disable-next-line no-await-in-loop -- 逐状态**串行**：并开两个浏览器会与 dev server 抢核
    const context = await browser.newContext({
      forcedColors: state.forcedColors ? "active" : "none",
      locale: "zh-CN",
      reducedMotion: state.reducedMotion ? "reduce" : "no-preference",
      viewport: { height: args.height, width: args.width },
    });
    try {
      // oxlint-disable-next-line no-await-in-loop -- 同上
      await context.addInitScript(probes.installDomRuntime);
      /* 主题走 `next-themes` 的持久化键（与 `screenshot.mjs` 同一处）：首帧前写好 ⇒ 渲染出来就是那一态。 */
      // oxlint-disable-next-line no-await-in-loop -- 同上
      await context.addInitScript((/** @type {string} */ wanted) => {
        try {
          window.localStorage.setItem("theme", wanted);
        } catch {
          /* 隐私模式等场景下写不进去：读到默认态，不当成失败。 */
        }
      }, state.theme);
      // oxlint-disable-next-line no-await-in-loop -- 同上
      const page = await context.newPage();
      for (const plan of plans) {
        // oxlint-disable-next-line no-await-in-loop -- 逐屏串行：后一屏要复用前一屏已编译好的路由
        await probePlanForState({ page, plan, state, args, env, byId });
      }
    } finally {
      // oxlint-disable-next-line no-await-in-loop -- 同上
      await context.close();
    }
  }
  return plans.map((plan) => byId.get(plan.id) ?? emptyReading(plan, "failed", "没有任何读数"));
}

/**
 * 落盘文件名：`log/design-audit/render-<时间戳>.json`（按次命名不覆盖）。
 *
 * @param {Date} now
 */
export function reportFileName(now = new Date()) {
  const stamp = now.toISOString().replaceAll(":", "-").replaceAll(".", "-");
  return path.join(OUTPUT_DIR, `render-${stamp}.json`);
}

/**
 * 主流程。
 *
 * @param {{ argv?: string[], fetchImpl?: typeof fetch, root?: string }} [io]
 * @returns {Promise<number>} 退出码
 */
export async function main(io = {}) {
  const argv = io.argv ?? process.argv.slice(2);
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const inventory = buildInventory();
  if (
    inventory.screens.length === 0 ||
    inventory.missing.length > 0 ||
    inventory.drift.length > 0
  ) {
    process.stderr.write(
      `${TAG} ✗ 界面清单不完整（缺 ${String(inventory.missing.length)} 屏 / 漂移 ${String(
        inventory.drift.length,
      )} 处）—— 退 2：先跑 pnpm design:audit 看静态层报的清单问题。\n`,
    );
    return 2;
  }
  const plans = selectScreens(inventory.screens, args.screen).map(planFor);
  if (plans.length === 0) {
    process.stderr.write(`${TAG} ✗ --screen「${args.screen ?? ""}」一个屏都没匹配上。\n`);
    return 1;
  }
  const root = io.root ?? resolveRepoRoot();
  const port = resolveAppPort(root);
  const origin = `http://127.0.0.1:${String(port)}`;

  const browser = await checkBrowserReady();
  if (browser.verdict !== "ready") {
    process.stderr.write(`${TAG} ✗ 浏览器不可用：\n${describeBrowserMissing(browser)}\n`);
    return 2;
  }
  /** @type {number | null} */
  let startedPid = null;
  if (await isAppUp(origin, { fetchImpl: io.fetchImpl })) {
    process.stdout.write(`${TAG} 复用已在跑的应用：${origin}\n`);
  } else {
    if (!args.startServer) {
      process.stderr.write(
        `${TAG} ✗ 应用没在跑（${origin} 无响应），而 --no-server 表示不要自己起。\n` +
          `${TAG}   先起应用（pnpm dev 或双击 tools/start/start-web.ps1），再跑本命令。\n`,
      );
      return 2;
    }
    process.stdout.write(`${TAG} 应用没在跑，正在起（scripts/dev.mjs，端口 ${String(port)}）…\n`);
    try {
      const started = await startDevServer({
        fetchImpl: io.fetchImpl,
        port,
        root,
        timeoutMs: args.serverTimeoutMs,
      });
      startedPid = started.pid;
      process.stdout.write(`${TAG} 应用已就绪：${origin}\n`);
    } catch (error) {
      process.stderr.write(
        `${TAG} ✗ 起应用失败：${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 2;
    }
  }

  /** @type {Reading[]} */
  let readings = [];
  /** 本次按 --seed-empty-project 建过的空项目（没建 = null）；写进读数 —— 读的人要看得见这次动过库。 */
  let seededProject = null;
  /** @param {string} name */
  const onSeeded = (name) => {
    seededProject = name;
    process.stdout.write(
      `${TAG} 本地库没有项目：已按 --seed-empty-project 经应用流程建了一个空项目「${name}」（写库）。\n`,
    );
  };
  try {
    const chromium = (await import("@playwright/test")).chromium;
    const launched = await chromium.launch();
    try {
      if (args.matrix) {
        if (args.forcedColors || args.reducedMotion) {
          process.stderr.write(
            `${TAG} --matrix 只读溢出 / 截断，忽略 --forced-colors / --reduced-motion。\n`,
          );
        }
        readings = await runMatrix(launched, plans, { origin, root, onSeed: onSeeded }, args);
      } else {
        readings = await runAll(launched, plans, { origin, root, onSeed: onSeeded }, args);
      }
    } finally {
      await launched.close();
    }
  } catch (error) {
    process.stderr.write(
      `${TAG} ✗ 读数没跑成：${error instanceof Error ? (error.stack ?? String(error)) : String(error)}\n`,
    );
    return 2;
  } finally {
    if (startedPid !== null) {
      process.stdout.write(
        `${TAG} 收掉自己起的应用：${reapDevServer({ pid: startedPid, root })}\n`,
      );
    }
  }
  const reportPath = path.resolve(root, reportFileName());
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const payload = JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      inventory: inventory.screens.length,
      readings,
      seededProject,
    },
    null,
    2,
  );
  fs.writeFileSync(reportPath, `${payload}\n`);
  if (args.json) {
    process.stdout.write(`${payload}\n`);
  } else {
    process.stdout.write(
      `${renderReport(readings, inventory.screens.length)
        .split("\n")
        .map((line) => (line === "" ? line : `${TAG} ${line}`))
        .join("\n")}\n`,
    );
  }
  process.stdout.write(`${TAG} 读数全文：${reportPath}\n`);
  const incomplete = readings.filter(
    (reading) =>
      reading.status === "failed" || (reading.status === "probed" && reading.partial !== null),
  );
  if (incomplete.length > 0) {
    process.stderr.write(
      `${TAG} ✗ 有 ${String(incomplete.length)} 屏没探到或没探完整 —— 退 2：本次读数不覆盖全部界面。\n`,
    );
    return 2;
  }
  return 0;
}
const isEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isEntry) {
  try {
    process.exit(await main());
  } catch (error) {
    const detail = error instanceof Error ? (error.stack ?? String(error)) : String(error);
    process.stderr.write(`${TAG} ${detail}\n`);
    process.exit(2);
  }
}
