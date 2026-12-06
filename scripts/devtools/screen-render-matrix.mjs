/**
 * 逐界面设计审计 · 渲染态层 —— **视口矩阵档**（ISSUE #6167）。
 *
 * 默认渲染态审计只跑 1440×900 一档；桌面窗口可以缩到最小、也可以放到最大，
 * 「哪一档开始横向溢出 / 哪一档开始截断」没有读数。本模块在同一屏上逐档改视口，
 * 只读这两类（不跑 Tab、不跑 axe、不截图），并把「首个出问题的视口」挑出来。
 *
 * ## 为什么先在大视口打开、再逐档缩
 *
 * 小视口下侧栏可能折叠、导航项被收进菜单 —— 先在大视口到达那一屏，再改视口，
 * 等价于用户把窗口缩小；既避免「导航不到」被误读成「这一屏在矩阵里没探」，
 * 也省掉每档一次导航。
 *
 * ## 候选不是判决
 *
 * 与静态层同一条边界（规范 03 §3.16.4）：溢出 / 截断是读数，要不要改、判几级
 * 仍归人。矩阵档不改变缺省的两态读数。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */
import * as derive from "./screen-render-derive.mjs";
import { openScreen } from "./screen-render-nav.mjs";
import * as probes from "./screen-render-probes.mjs";

/**
 * 视口矩阵的默认挡位（宽 × 高，升序）。
 *
 * 1024×700 是本仓桌面窗口的最小档（与 `tauri.conf.json` 的 minWidth/minHeight 对齐）；
 * 其余三档覆盖常见窗口大小。200% 缩放在 CSS 里等价于更窄的逻辑视口，由最小档近似。
 */
export const MATRIX_SIZES = [
  { height: 700, width: 1024 },
  { height: 800, width: 1280 },
  { height: 900, width: 1440 },
  { height: 1080, width: 1920 },
];

/** 矩阵档先在这个视口打开屏幕（与缺省渲染态审计同一档）。 */
export const MATRIX_BASE_VIEWPORT = { height: 900, width: 1440 };

/**
 * 矩阵挡位的可读标签（`1024×700 / 1280×800 / …`）。
 *
 * @returns {string}
 */
export function matrixSizesLabel() {
  return MATRIX_SIZES.map((size) => `${String(size.width)}×${String(size.height)}`).join(" / ");
}

/**
 * 矩阵的一行（一档视口的读数）。
 *
 * @typedef {object} MatrixRow
 * @property {number} width
 * @property {number} height
 * @property {number} overflowPx 页面横向溢出（0 = 没溢出）
 * @property {number} truncated 真被裁掉的文字处数
 * @property {string | null} error 这一档没读成时的原因（没读成 ≠ 0 处）
 */

/**
 * 从逐档行里挑出**首个**出问题的视口（按 `MATRIX_SIZES` 的顺序，忽略没读成的行）。
 *
 * 「首个」是读数不是判决：非单调的布局（例如超大视口反而溢出）由逐档行自己说话。
 *
 * @param {MatrixRow[]} rows
 * @returns {{ overflowFirst: MatrixRow | null, truncatedFirst: MatrixRow | null }}
 */
export function summarizeMatrix(rows) {
  const valid = rows.filter((row) => row.error === null);
  return {
    overflowFirst: valid.find((row) => row.overflowPx > 0) ?? null,
    truncatedFirst: valid.find((row) => row.truncated > 0) ?? null,
  };
}

/**
 * 矩阵档的空读数（运行期到不了 / 完全没读成）。
 *
 * @param {import("./screen-render.mjs").Reading} reading 只借形状，不读字段
 * @param {"failed" | "unreachable"} status
 * @param {string} reason
 * @returns {import("./screen-render.mjs").Reading}
 */
function blankReading(reading, status, reason) {
  return {
    ...reading,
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
}

/**
 * 一屏的矩阵读数骨架。
 *
 * @param {{ id: string, kind: string, label: string }} plan
 * @returns {import("./screen-render.mjs").Reading}
 */
function matrixReading(plan) {
  return {
    forcedColors: null,
    id: plan.id,
    kind: plan.kind,
    label: plan.label,
    matrix: {
      overflowFirst: null,
      rows: [],
      sizes: MATRIX_SIZES,
      truncatedFirst: null,
    },
    own: [],
    page: null,
    partial: null,
    reason: null,
    reducedMotion: null,
    scrollers: [],
    shots: {},
    shell: [],
    smallTargets: [],
    states: ["matrix"],
    status: "probed",
    style: null,
    tabs: null,
    themes: [],
  };
}

/**
 * 逐档跑矩阵。声明的「运行期到不了」不进浏览器，直接落一条带原因的读数。
 *
 * @param {import("@playwright/test").Browser} browser
 * @param {Array<import("./screen-render.mjs").Plan>} plans
 * @param {{ onSeed?: (name: string) => void, origin: string, root: string }} env
 * @param {{ seedEmptyProject: boolean, settleMs: number, theme: string }} args
 * @returns {Promise<import("./screen-render.mjs").Reading[]>}
 */
export async function runMatrix(browser, plans, env, args) {
  /** @type {Map<string, import("./screen-render.mjs").Reading>} */
  const byId = new Map();
  for (const plan of plans) {
    if (plan.unreachable !== null) {
      byId.set(plan.id, blankReading(matrixReading(plan), "unreachable", plan.unreachable));
    }
  }
  const theme = args.theme === "light" ? "light" : "dark";
  const context = await browser.newContext({
    forcedColors: "none",
    locale: "zh-CN",
    reducedMotion: "no-preference",
    viewport: MATRIX_BASE_VIEWPORT,
  });
  try {
    await context.addInitScript(probes.installDomRuntime);
    /* 主题走 `next-themes` 的持久化键（与 `screen-render.mjs` 同一处）。矩阵只跑一态：
     * 溢出 / 截断与明暗无关，跑两遍只是把同一份读数抄两次。 */
    await context.addInitScript((/** @type {string} */ wanted) => {
      try {
        window.localStorage.setItem("theme", wanted);
      } catch {
        /* 隐私模式等场景下写不进去：读到默认态，不当成失败。 */
      }
    }, theme);
    const page = await context.newPage();
    for (const plan of plans) {
      if (plan.unreachable !== null) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 逐屏串行：后一屏要复用前一屏已编译好的路由
      await page.setViewportSize(MATRIX_BASE_VIEWPORT);
      // oxlint-disable-next-line no-await-in-loop -- 同上
      const opened = await openScreen(page, env.origin, plan, args.settleMs, {
        seed: args.seedEmptyProject,
      });
      if (opened.ok && opened.seeded !== undefined) {
        env.onSeed?.(opened.seeded);
      }
      const reading = matrixReading(plan);
      byId.set(plan.id, reading);
      const matrix = reading.matrix;
      if (matrix === null) {
        continue;
      }
      if (!opened.ok) {
        for (const size of MATRIX_SIZES) {
          matrix.rows.push({ ...size, error: opened.reason, overflowPx: 0, truncated: 0 });
        }
        reading.partial = opened.reason;
        reading.status = "failed";
        reading.reason = opened.reason;
        continue;
      }
      for (const size of MATRIX_SIZES) {
        // oxlint-disable-next-line no-await-in-loop -- 逐档串行：后一档要在前一档布局稳定之后读
        await page.setViewportSize(size);
        // oxlint-disable-next-line no-await-in-loop -- 等两帧再读，避免读到改视口当帧的旧布局
        await page.evaluate(
          () =>
            new Promise((/** @type {(value: unknown) => void} */ resolve) => {
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  resolve(null);
                }),
              );
            }),
        );
        // oxlint-disable-next-line no-await-in-loop -- 同上
        const census = await page.evaluate(probes.censusDom);
        if (census === null) {
          matrix.rows.push({
            ...size,
            error: "页内助手没装上：溢出 / 截断读数缺失",
            overflowPx: 0,
            truncated: 0,
          });
          reading.partial =
            reading.partial === null
              ? `${String(size.width)}×${String(size.height)}：页内助手没装上`
              : `${reading.partial}；${String(size.width)}×${String(size.height)}：页内助手没装上`;
          continue;
        }
        matrix.rows.push({
          ...size,
          error: null,
          overflowPx: Math.max(0, census.page.sw - census.page.cw),
          truncated: derive.deriveTruncated(census).length,
        });
      }
      const summary = summarizeMatrix(matrix.rows);
      matrix.overflowFirst = summary.overflowFirst;
      matrix.truncatedFirst = summary.truncatedFirst;
      if (matrix.rows.every((row) => row.error !== null)) {
        reading.status = "failed";
        reading.reason = "所有视口都没读成";
      }
    }
  } finally {
    await context.close();
  }
  return plans.map((plan) => {
    const reading = byId.get(plan.id);
    return reading ?? blankReading(matrixReading(plan), "failed", "没有任何读数");
  });
}
