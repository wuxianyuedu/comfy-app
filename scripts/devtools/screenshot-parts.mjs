import process from "node:process";
import { checkEnvFile } from "./env-preflight.mjs";
import { blankVerdict, toBlankReading } from "./screenshot-diagnostics.mjs";

/**
 * 主题档位：明 / 暗 / 两态都要。
 *
 * ⚠️ 本文件是 `.mjs`（跨平台逻辑都写 Node，见硬规则 12）—— **不能写 `export type`**：
 * 它按纯 JS 解析（`export type` 是解析期错误，vitest / rolldown 直接崩）。类型走
 * JSDoc 注解表达。
 *
 * @typedef {"light" | "dark"} Theme
 */

/**
 * @typedef {{
 *   route: string,
 *   out: string | null,
 *   theme: Theme | "both",
 *   width: number,
 *   height: number,
 *   fullPage: boolean,
 *   click: string | null,
 *   settleMs: number,
 *   waitFor: string | null,
 *   allowBlank: boolean,
 *   startServer: boolean,
 *   serverTimeoutMs: number,
 *   help: boolean,
 * }} ScreenshotArgs
 */

/** 帮助文本。 */
export function usage() {
  return [
    "用法：pnpm screenshot [路由] [选项]",
    "",
    "  路由                    应用内路由，**不是侧栏 view 名**（缺省 /）",
    "  --out <path>            输出 PNG 路径（缺省 log/screenshots/<路由>-<主题>.png）",
    "  --theme light|dark|both  主题（缺省 both = 明暗两态各一张）",
    "  --width <px>            视口宽（缺省 1440）",
    "  --height <px>           视口高（缺省 900）",
    "  --full-page             整页截图（缺省只截视口）",
    "  --wait-for <选择器>     等某个元素出现再截（首屏数据落定的可靠信号）",
    "  --allow-blank           允许拍到骨架/空态（缺省不许：这种图不算交付截图、退 1）",
    "  --click <选择器>        页面就绪后点击它再截（sidebar view 等非路由屏的入口）",
    "  --settle <ms>           截图前额外静置毫秒（缺省 2000）",
    "  --timeout <ms>          起应用时等它监端口的上限（缺省 180000）",
    "  --no-server             不自己起应用（应用必须已经在跑）",
    "  -h, --help              显示帮助",
    "",
    "首次使用（一次性；缺了本命令会自己把该跑的命令报出来）：",
    "  pnpm env:init                                              # 生成 .env（应用启动时要读它）",
    "  pnpm exec playwright install chromium chromium-headless-shell",
    "                                                             # 两个下载物：无头档走 headless shell，只装 chromium 不够",
    "",
    "侧栏 view 名不是路由：「所有项目 / 历史 / 队列 / 设置」这类屏是 /workspace 上切 view，",
    "没有自己的 URL。本脚本只认真实路由（/settings 是路由，works 不是）；传了已知 view 名会",
    "被拒绝，并把可复跑的形状念出来。非路由屏的现成形状：",
    "  pnpm screenshot /workspace --click \"button:has-text('历史')\" --theme dark",
    "",
    "截图落本机（log/ 不进库）；上传到诉求单走现成命令：",
    "  pnpm exec cnb issues upload-image --repo moon-read/comfy-app-t3 --file <上面打印的路径> --number <诉求单号>",
  ].join("\n");
}

/**
 * 把 {@link viewNameVerdict} 的结论念成人话（可复跑命令直接可抄）。
 *
 * @param {{verdict: import("../screenshot-view-routes.mjs").ViewNameVerdict, args: ScreenshotArgs}} input
 * @returns {string}
 */
export function renderViewNameRejection(input) {
  const { verdict, args } = input;
  const lines = [
    `「${verdict.input}」是侧栏 view 名，不是应用内路由 —— 本仓的多数「屏」是 /workspace 上切 view，`,
    "没有自己的 URL（照原样截到的是 404 空态，而 404 页看起来像正常渲染）。",
    "",
    "非路由屏的现成形状（点开侧栏那一项再截）：",
    `  pnpm screenshot /workspace --click "${verdict.click}"`,
  ];
  if (verdict.route) {
    lines.push(
      "",
      verdict.route === "/workspace"
        ? `「${verdict.label}」就是 /workspace 这一页上的 view（点它之前得先到那儿）。`
        : `这一屏确实是路由：直接把路由写在第一位：`,
      `  pnpm screenshot ${verdict.route}`,
    );
  }
  if (args.click) {
    lines.push(
      "",
      `（本次已带 --click "${args.click}"，但它点之前得先到 /workspace —— 路由换成 /workspace 再跑。）`,
    );
  }
  return lines.join("\n");
}

/**
 * 应用在不在跑（探一次端口）。
 *
 * @param {string} origin
 * @param {{timeoutMs?: number | undefined, fetchImpl?: typeof fetch | undefined}} [io]
 * @returns {Promise<boolean>}
 */
export async function isAppUp(origin, io = {}) {
  const fetchImpl = io.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, io.timeoutMs ?? 1500);
  try {
    const res = await fetchImpl(origin, { signal: controller.signal });
    return res.status > 0;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 这一张图「是不是真界面」的读数（相关记录）：骨架标记数 + 可见文本长度。
 *
 * 取的是本仓 `Skeleton` 基元自己的标记（`data-slot="skeleton"`，`src/components/ui/skeleton.tsx`），
 * 不猜类名 / 角色 —— 那些在健康页面上到处都是（`role="status"` 在 `src` 里 72 处）。
 * 判定本身在 {@link blankVerdict}（纯函数，可单测）；这里只负责从页面取那几个数。
 *
 * @param {{evaluate: (fn: () => unknown) => Promise<unknown>}} page
 * @returns {Promise<{blank: boolean, reason: string}>}
 */
export async function probeBlankState(page) {
  const reading = toBlankReading(
    await page.evaluate(() => {
      const skeletons = document.querySelectorAll('[data-slot="skeleton"]').length;
      const text = document.body.innerText.replaceAll(/\s+/gu, " ").trim();
      return { skeletons, textLength: text.length };
    }),
  );
  /* 说不出形状（页面换了 evaluate 的返回、字段名漂了）⇒ 按「判不出」处理：
   * 不拦。误杀会让健康流程每次退 1，那比漏报更坏。 */
  if (reading === null) {
    return { blank: false, reason: "" };
  }
  return blankVerdict(reading);
}

/**
 * 起应用**之前**先判 `.env`（判据与 `pnpm dev` / 编排器同一份：`env-preflight.mjs`）。
 *
 * 为什么放在起服务之前：这条预检住进 dev server 里，所以缺 `.env` 时截图脚本收到的是
 * 「应用起不来（退出码 1）+ 一段 dev server 的日志尾巴」—— 判据在，但读者要自己从日志里
 * 认出那是 `.env` 的事（相关记录的现场）。这里提前问一次，把可行动的那一条直接念出来；
 * **不另立判据**（复用 `checkEnvFile`），也不改启动链的任何行为。
 *
 * @param {string} root 项目根（绝对路径）
 * @param {Record<string, string | undefined>} envVars
 * @returns {string | null} 可行动提示；通过返回 null
 */
export function envProblemHint(root, envVars = process.env) {
  const problem = checkEnvFile(root, envVars);
  if (!problem) {
    return null;
  }
  return [
    "[screenshot] ✗ 环境配置未就绪（应用起不来，截图也就无从谈起）：",
    problem.message,
    "[screenshot]   补齐：pnpm env:init（只补缺失的键，不覆盖已有配置）",
  ].join("\n");
}
