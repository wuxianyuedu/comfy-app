import path from "node:path";
import {
  DEFAULT_HEIGHT,
  DEFAULT_SERVER_TIMEOUT_MS,
  DEFAULT_SETTLE_MS,
  DEFAULT_WIDTH,
} from "./screenshot.mjs";
import * as derive from "./screen-render-derive.mjs";
import * as probes from "./screen-render-probes.mjs";
import { matrixSizesLabel } from "./screen-render-matrix.mjs";

/**
 * 这几份形状的出处都在探针模块：页内函数序列化之后没有类型可言，形状由 JSDoc 钉。
 *
 * @typedef {import("./screen-render-derive.mjs").Candidate} Candidate
 * @typedef {import("./screen-render-probes.mjs").Census} Census
 * @typedef {import("./screen-render-derive.mjs").SmallTarget} SmallTarget
 */

/**
 * @typedef {import("@playwright/test").Page} Page
 * @typedef {import("@playwright/test").Browser} Browser
 */

/** 一屏最多按多少次 Tab（防焦点陷阱把一次审计拖死）。 */
export const DEFAULT_MAX_TABS = 400;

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
export function parseArgs(argv) {
  /** @param {string} flag */
  const get = (flag) => {
    const index = argv.indexOf(flag);
    return index === -1 ? "" : (argv[index + 1] ?? "").trim();
  };
  /**
   * @param {string} raw
   * @param {number} fallback
   */
  const intOr = (raw, fallback) => {
    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  };
  const themeRaw = (get("--theme") || "both").toLowerCase();
  return {
    forcedColors: argv.includes("--forced-colors"),
    height: intOr(get("--height"), DEFAULT_HEIGHT),
    help: argv.includes("--help") || argv.includes("-h"),
    json: argv.includes("--json"),
    matrix: argv.includes("--matrix"),
    maxTabs: intOr(get("--max-tabs"), DEFAULT_MAX_TABS),
    reducedMotion: argv.includes("--reduced-motion"),
    screen: get("--screen") || null,
    seedEmptyProject: argv.includes("--seed-empty-project"),
    serverTimeoutMs: intOr(get("--timeout"), DEFAULT_SERVER_TIMEOUT_MS),
    settleMs: intOr(get("--settle"), DEFAULT_SETTLE_MS),
    shots: !argv.includes("--no-shots"),
    startServer: !argv.includes("--no-server"),
    theme: themeRaw === "light" || themeRaw === "dark" ? themeRaw : "both",
    width: intOr(get("--width"), DEFAULT_WIDTH),
  };
}

/** 帮助文本。 */
export function usage() {
  return [
    "用法：pnpm design:audit:render [选项]",
    "",
    "  --screen <id|中文名>     只探某一屏（视图 id、settings:<分区>、surface:<名> 或中文名）",
    "  --theme light|dark|both  主题（缺省 both：第一态做全套读数，第二态只跑 axe 与截图）",
    "  --forced-colors          额外跑一遍 Windows 高对比度档（forced-colors: active）：",
    "                           读图标 / 文字与有效底色同色的处数、纯色块无边框无文字的处数",
    "  --reduced-motion         额外跑一遍减少动效档（prefers-reduced-motion: reduce）：",
    "                           读仍在跑的动画 / 过渡，以及声明了非零时长的元素",
    `  --matrix                 视口矩阵档（${matrixSizesLabel()}）：逐档只读横向溢出 / 截断，`,
    "                           不跑 Tab / axe / 截图；只跑暗色一态（溢出与明暗无关）",
    "  --width <px>             视口宽（缺省 1440）",
    "  --height <px>            视口高（缺省 900）",
    "  --max-tabs <n>           一屏最多按多少次 Tab（缺省 400）",
    "  --settle <ms>            每屏就绪后额外静置毫秒（缺省 2000）",
    "  --timeout <ms>           起应用时等它监端口的上限（缺省 180000）",
    "  --no-shots               不截图（只出读数）",
    "  --no-server              不自己起应用（应用必须已经在跑）",
    "  --seed-empty-project     本地库没有项目时，经应用自己的「新建创作 → 命名 → 创建项目」流程建一个空项目",
    "                           （会写库；缺省不写，项目级视图点名「进不去」）",
    "  --json                   结构化输出（人读报告不打）",
    "  -h, --help               显示帮助",
    "",
    "不动自己库的跑法（设置页停在「加载设置失败」时用它）：拷一份 db.sqlite 到 .tmp/ 下，",
    "                           对副本 DATABASE_URL=file:<绝对路径> pnpm db:push，再带同一个 DATABASE_URL 跑本命令。",

    "读数与截图落本机 log/design-audit/（不进库）。候选不是判决：提单前逐条读代码确认。",
    "静态那一层（源码文本、零网络）是 pnpm design:audit；两层互补，谁也不替代谁。",
  ].join("\n");
}

/**
 * 真的按 Tab 走一遍。
 *
 * 先把焦点挪开，再给 Tab 序列拍一张「未聚焦」的底片 —— 浮层一打开往往自动聚焦在搜索框上，
 * 不挪开的话底片拍到的就是聚焦态，那一处会被误报成「看不见焦点环」。然后从第一个站点一路
 * Tab 到底（绕回起点即停）。焦点落进内嵌页时直接接到它后面的站点（内嵌文档不归本工具读）。
 *
 * @param {Page} page
 * @param {number} maxTabs
 * @param {{ shotsDir: null | string, slug: string }} options `shotsDir` 为 null = 不截聚焦态
 * @returns {Promise<{ candidates: Candidate[], framesSkipped: number, stops: number }>}
 */
export async function walkFocus(page, maxTabs, options) {
  await page.evaluate(probes.freezeTransitions, true);
  await page.evaluate(probes.releaseFocus);
  const sites = await page.evaluate(probes.listFocusables);
  /** @type {Map<string, string>} */
  const base = new Map();
  for (const site of sites) {
    base.set(site.path, site.sig);
  }
  const seen = new Set();
  /** @type {Candidate[]} */
  const candidates = [];
  let stops = 0;
  let framesSkipped = 0;
  try {
    let step = await page.evaluate(probes.focusFirst);
    for (let pressed = 0; pressed < maxTabs && step; pressed += 1) {
      if (step.inFrame) {
        framesSkipped += 1;
        // oxlint-disable-next-line no-await-in-loop -- 走 Tab 天然是串行的：下一站取决于上一站之后焦点落在哪
        step = await page.evaluate(probes.focusAfterFrames);
        continue;
      }
      if (seen.has(step.path)) {
        break;
      }
      seen.add(step.path);
      stops += 1;
      const verdict = derive.judgeFocus(step, base.get(step.path));
      let visible = verdict.visible;
      if (visible === null) {
        // oxlint-disable-next-line no-await-in-loop -- 同上
        visible = derive.judgeBlurCompare(await page.evaluate(probes.blurCompare));
      }
      const kind = derive.focusKindOf(step.tag, step.role);
      if (visible === false) {
        // oxlint-disable-next-line no-await-in-loop -- 同上：这一处此刻正被聚焦着，截完再往下走
        const shot = await shootFocused(page, step, options, candidates.length);
        candidates.push({
          h: step.h,
          key: step.key,
          kind,
          level: kind === "control" ? "P0" : "P2",
          name: step.name,
          path: step.path,
          reason: `${kind === "control" ? "控件" : "带 tabindex 的容器"}「${step.name}」${verdict.reason}`,
          region: step.region,
          rule: "focus-ring",
          shot,
          tag: step.tag,
          w: step.w,
        });
      }
      // oxlint-disable-next-line no-await-in-loop -- 同上
      await page.keyboard.press("Tab");
      // oxlint-disable-next-line no-await-in-loop -- 同上：按完才读得到当前焦点
      step = await page.evaluate(probes.readActive);
    }
  } finally {
    await page.evaluate(probes.freezeTransitions, false);
    await page.evaluate(probes.releaseFocus);
  }
  return { candidates, framesSkipped, stops };
}

/**
 * 给「看不见焦点环」的那一处截一张**聚焦态**（元素四周各留 24px）—— 提单时的证据图。
 * 元素与视口不相交就不截（裁出来是空白，不成证据）。
 *
 * @param {Page} page
 * @param {import("./screen-render-probes.mjs").FocusStep} step
 * @param {{ shotsDir: null | string, slug: string }} options
 * @param {number} index 这一处是这一屏的第几个候选（文件名用）
 * @returns {Promise<string | undefined>} 截图落点（相对仓库根）；没截 = undefined
 */
export async function shootFocused(page, step, options, index) {
  if (options.shotsDir === null) {
    return undefined;
  }
  const viewport = page.viewportSize();
  if (viewport === null) {
    return undefined;
  }
  const pad = 24;
  const left = Math.max(0, step.x - pad);
  const top = Math.max(0, step.y - pad);
  const right = Math.min(viewport.width, step.x + step.w + pad);
  const bottom = Math.min(viewport.height, step.y + step.h + pad);
  if (right - left < 8 || bottom - top < 8) {
    return undefined;
  }
  const file = path.join(options.shotsDir, `${options.slug}-focus-${String(index + 1)}.png`);
  await page.screenshot({
    clip: { height: bottom - top, width: right - left, x: left, y: top },
    path: file,
  });
  return file;
}

/**
 * 把第二态的读数并进第一态的（同一处候选合并主题，不重复计数）。
 *
 * @param {Reading} target
 * @param {Omit<Reading, "id" | "kind" | "label">} extra
 */
export function mergeInto(target, extra) {
  target.themes = [...new Set([...target.themes, ...extra.themes])];
  target.states = [...new Set([...target.states, ...extra.states])];
  target.shots = { ...target.shots, ...extra.shots };
  if (extra.forcedColors) {
    target.forcedColors = extra.forcedColors;
  }
  if (extra.reducedMotion) {
    target.reducedMotion = extra.reducedMotion;
  }
  /** @param {Candidate} item */
  const keyOf = (item) => `${String(item.rule)}|${String(item.path)}|${String(item.region)}`;
  for (const item of extra.own) {
    const found = target.own.find((own) => keyOf(own) === keyOf(item));
    if (found) {
      found.themes = [...new Set([...(found.themes ?? []), ...(item.themes ?? [])])];
    } else {
      target.own.push(item);
    }
  }
  const shellKeys = new Set(target.shell.map(keyOf));
  for (const item of extra.shell) {
    if (!shellKeys.has(keyOf(item))) {
      target.shell.push(item);
      shellKeys.add(keyOf(item));
    }
  }
}

/** 一屏没探到时的空读数。 */
/**
 * @param {Plan} plan
 * @param {Reading["status"]} status
 * @param {string} reason
 */
export function emptyReading(plan, status, reason) {
  /** @type {Reading} */
  const reading = {
    id: plan.id,
    kind: plan.kind,
    label: plan.label,
    forcedColors: null,
    matrix: null,
    own: [],
    page: null,
    partial: null,
    reason,
    reducedMotion: null,
    scrollers: [],
    shots: {},
    shell: [],
    smallTargets: [],
    states: [],
    status,
    style: null,
    tabs: null,
    themes: [],
  };
  return reading;
}

/**
 * 记一次失败：做全套读数的那一态失败 ⇒ 整屏 `failed`；
 * 第二态失败 ⇒ 已有读数保留，只标「没探完整」。
 *
 * @param {Map<string, Reading>} byId
 * @param {Plan} plan
 * @param {string} theme
 * @param {string} reason
 * @param {boolean} full 这一态是不是做全套读数的那一态
 */
export function noteFailure(byId, plan, theme, reason, full) {
  const existing = byId.get(plan.id);
  const text = `${theme}：${reason}`;
  if (existing && !full) {
    existing.partial = existing.partial === null ? text : `${existing.partial}；${text}`;
    return;
  }
  byId.set(plan.id, emptyReading(plan, "failed", text));
}
