#!/usr/bin/env node
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * screenshot.mjs — 「改后真实运行截图」的**执行入口**（ISSUE #3780 / 规范 §13.12）。
 *
 * ## 它解决什么
 *
 * 规范 §13.12 要求：改了用户看得见的界面，交付时附一张「改后真实运行」截图并回帖到
 * 诉求那张 Issue。这条纪律此前**没有执行工具** —— 本仓的截图能力其实**已经有了**
 * （`@playwright/test` 是 devDependency、chromium 由 `pnpm exec playwright install`
 * 装、e2e 那 22 份 spec 天天在用），缺的只是「把浏览器开起来、把某一屏拍下来」这一格
 * 入口，于是每次 UI 改动都以「当前无可用的图形化运行与截图环境」收场。
 *
 * 本脚本把那**一格**补上：起应用（没起就自己起）→ 开无头 chromium → 打开指定路由 →
 * 按明暗两态各截一张 → 打印本机路径与上传命令。
 *
 * ## 口径（四条）
 *
 * · **截的是真界面**：走的是应用自己的 dev server（`scripts/dev.mjs`，与 `pnpm dev`
 *   同一条入口），不是 Storybook 的假形态、不是设计稿（§13.12.2 第 1 条）。
 * · **端口只认一处**：走 `scripts/app-port.mjs` 的 `resolveAppPort()`（与 dev / 启动器 /
 *   Playwright 同源），不自拼端口（§1.1）。
 * · **图落本机**：`log/screenshots/**`（`/log/` 已被 `.gitignore` 忽略）—— 截图是交付
 *   读数，不是仓库产物（§13.12.2 第 3 条）。
 * · **发图不归本脚本**：上传走 `cnb issues upload-image`（§13.12.3 的现成命令），
 *   本脚本只负责把路径念出来 —— 平台侧动作不进本地工具（§13.12.4 同一条纪律）。
 *
 * ## 用法
 *
 * ```bash
 * pnpm screenshot /settings                    # 默认明暗两态各一张
 * pnpm screenshot /settings --theme dark       # 只截暗色
 * pnpm screenshot / --out D:\tmp\a.png         # 指定落点（只截一张时用）
 * pnpm screenshot /workspace --full-page       # 整页而不是只截视口
 * pnpm screenshot / --no-server                # 应用已经在跑，别自己起
 * pnpm screenshot /history --settle 5000 --allow-blank  # 明知这一屏是空态/骨架
 * ```
 *
 * ## 失败时说得出根因（ISSUE #6470）
 *
 * 只打一句 playwright 的 `waitForSelector: Timeout`，等于把「路由点错了 / 页面停在骨架 /
 * 后端报错」三种完全不同的处境压成同一句话。所以：
 *
 * · **失败时念现场**：dev server 日志末 30 行（`startDevServer().log()`，自己起的那一次）
 *   + 浏览器 `console.error` / `pageerror`（`captureOne` 全程挂监听，判据在
 *   `./screenshot-diagnostics.mjs`）。日志里若有「`no such column`」那类形状，
 *   再补一句「开发库 schema 落后 ⇒ `pnpm db:push`」。
 * · **不把骨架当成功**：未给 `--wait-for` 时，截完先取一次读数（`data-slot="skeleton"`
 *   还在场 / 可见文本 0 字）⇒ 判到就**不报 ✓、退 1**，并给三条出口；确实要一张空态图
 *   就显式 `--allow-blank`。
 *
 * ## 侧栏 view 名不是路由（ISSUE #6394）
 *
 * 本仓多数「屏」是 `/workspace` 上的 view 切换（`WorkspaceViewStack` 按
 * `NavItems` 的 view id 切组件），**没有独立路由**：`pnpm screenshot works`
 * 拍到的是 `/works` 上的 404 空态，而那张 404 看起来「渲染正常」、读数不红。
 * 所以第一个位置参数**只认真实 Next 路由**；看着像已知 view id / 侧栏项名的
 * 取值一律拒绝并念出可复跑的形状（{@link viewNameVerdict}）。脚本不另立判定：
 * view 名字表与报错里的点击选择器都由 `../screenshot-view-routes.mjs` 那一处给。
 *
 * Git Bash（MSYS）注意：以 `/` 开头的参数会被路径转换翻成 Windows 路径
 * （实测 `/settings` → `D:/Program Files/Git/settings`，ISSUE #4161）。
 * 出口任选其一：`MSYS_NO_PATHCONV=1` 前缀；路由以 `//` 开头（双斜杠不参与
 * 转换）；或去掉开头斜杠（`pnpm screenshot settings`）。脚本会对能识别的
 * 改写形状自动恢复，恢复不了的给可读报错。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";

import { resolveAppPort, resolveRepoRoot } from "../app-port.mjs";
import { runGateStep } from "../launcher-core/shell.mjs";
import { checkEnvFile } from "./env-preflight.mjs";
import { checkBrowserReady, describeBrowserMissing } from "../../e2e/support/preflight-browser.mjs";
import { viewNameVerdict } from "../screenshot-view-routes.mjs";
import {
  blankAcceptance,
  blankVerdict,
  collectBrowserError,
  describeCaptureFailure,
  toBlankReading,
} from "./screenshot-diagnostics.mjs";

/** 截图落点（相对仓库根）—— `/log/` 在 `.gitignore` 里，图不进库。 */
export const SCREENSHOT_DIR = path.join("log", "screenshots");

/** 视口缺省值（1440×900 是本仓 e2e 常用档位，够宽也够高）。 */
export const DEFAULT_WIDTH = 1440;
export const DEFAULT_HEIGHT = 900;

/** 截图前额外静置的毫秒数（等首屏数据落定；网络空闲由调用处另外等）。 */
export const DEFAULT_SETTLE_MS = 2000;

/** 起应用时等它监端口的上限（dev server 首帧要现场编译，给足）。 */
export const DEFAULT_SERVER_TIMEOUT_MS = 180_000;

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

/**
 * 解析命令行。纯函数（不碰文件系统、不起进程）⇒ 可单测。
 *
 * @param {string[]} argv
 * @returns {ScreenshotArgs}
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
   * @returns {number}
   */
  const intOr = (raw, fallback) => {
    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  };
  const themeRaw = (get("--theme") || "both").toLowerCase();
  /** @type {Theme | "both"} */
  const theme =
    themeRaw === "light" || themeRaw === "dark" || themeRaw === "both" ? themeRaw : "both";
  return {
    route: routeFrom(argv),
    out: get("--out") || null,
    theme,
    width: intOr(get("--width"), DEFAULT_WIDTH),
    height: intOr(get("--height"), DEFAULT_HEIGHT),
    fullPage: argv.includes("--full-page"),
    click: get("--click") || null,
    settleMs: intOr(get("--settle"), DEFAULT_SETTLE_MS),
    waitFor: get("--wait-for") || null,
    /* 「拍到骨架/空态也算成功」的显式放行（ISSUE #6470）—— 缺省**不**放行：骨架图
     * 与「改后真实运行」长得一样，静默当成功比报错更坏。 */
    allowBlank: argv.includes("--allow-blank"),
    startServer: !argv.includes("--no-server"),
    serverTimeoutMs: intOr(get("--timeout"), DEFAULT_SERVER_TIMEOUT_MS),
    help: argv.includes("--help") || argv.includes("-h"),
  };
}

/** 带值的旗标（它们的下一个参数不是路由）。 */
const VALUE_FLAGS = new Set([
  "--click",
  "--out",
  "--theme",
  "--width",
  "--height",
  "--settle",
  "--timeout",
  "--wait-for",
]);

/**
 * 路由 = 第一个既不是旗标、也不是旗标取值的裸参数，经 {@link normalizeRoute}
 * 归一化（Git Bash 的 MSYS 路径转换改写在这里恢复，ISSUE #4161）。
 *
 * @param {string[]} argv
 * @returns {string}
 */
function routeFrom(argv) {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (token.startsWith("-")) {
      if (VALUE_FLAGS.has(token)) {
        i += 1;
      }
      continue;
    }
    return normalizeRoute(token);
  }
  return "/";
}

/** 参数是不是被 MSYS 路径转换改写成了 Windows 路径（盘符冒号开头）。
 *  应用内路由永远以 `/` 开头 —— 盘符形状只可能来自转换事故。
 *
 *  @param {string} route 归一化前的路由参数
 *  @returns {boolean} */
export function isMsysMangledRoute(route) {
  return /^[A-Za-z]:[/]/.test(route);
}

/**
 * 路由归一化（ISSUE #4161）：容忍 Git Bash 的 MSYS 路径转换、缺斜杠、双斜杠。
 *
 *  · 被转换的形状（盘符冒号开头）：能从安装根标记 `/git/` 恢复的就恢复
 *    （`D:/Program Files/Git/settings` → `/settings`）；恢复不了（安装根不叫
 *    Git）保持原样 —— 调用方（run）据此给指向 `MSYS_NO_PATHCONV` 的可读报错；
 *  · `//settings`（双斜杠不参与转换）→ `/settings`；
 *  · `settings`（没写斜杠）→ `/settings`；
 *  · 空值 → `/`（缺省路由）。
 *
 * @param {string} token 裸参数原值
 * @returns {string} 应用内路由（以 `/` 开头；恢复失败时可能是盘符路径）
 */
export function normalizeRoute(token) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const raw = String(token ?? "").trim();
  if (raw === "") {
    return "/";
  }
  if (isMsysMangledRoute(raw)) {
    /* 安装根的目录名以 Git 结尾（Program Files/Git、PortableGit…）：取**第一个**
     * `/git/`（不分大小写）标记之后的部分 —— 用户路由恰好以 /git 开头时，
     * first-match 落在安装根上，仍能完整恢复。整条以 /Git 结尾 = 用户只传了
     * 「/」被翻成安装根 → 缺省路由。PortableGit 这类「段尾是 git、前面没斜杠」
     * 的布局由第二层回退接住。 */
    if (/\/git$/i.test(raw)) {
      return "/";
    }
    const marker = raw.match(/\/git\/(?<rest>.*)$/i) ?? raw.match(/git[/](?<rest>.+)$/i);
    if (marker) {
      const rest = marker.groups?.rest ?? "";
      return rest === "" ? "/" : `/${rest}`;
    }
    return raw;
  }
  if (raw.startsWith("//")) {
    return `/${raw.slice(2)}`;
  }
  return raw.startsWith("/") ? raw : `/${raw}`;
}

/**
 * 两态都要时的取法（`both` → 先暗后亮：暗色是本仓的默认档，先给它）。
 *
 * @param {Theme | "both"} theme
 * @returns {Theme[]}
 */
export function themeList(theme) {
  return theme === "both" ? ["dark", "light"] : [theme];
}

/**
 * 路由 → 文件名片段（`/` → `home`）。
 *
 * @param {string} route
 * @returns {string}
 */
export function slugForRoute(route) {
  const trimmed = route.replaceAll(/^\/+|\/+$/gu, "");
  if (trimmed === "") {
    return "home";
  }
  return trimmed.replaceAll(/[^\w-]+/gu, "-").replaceAll(/^-+|-+$/gu, "") || "home";
}

/**
 * 某一张图的落点。`out` 给了就用它（且只截一张 —— 一个文件放两态没有意义）。
 *
 * @param {{root: string, route: string, theme: Theme, out: string | null}} input
 * @returns {string} 绝对路径
 */
export function outputPathFor(input) {
  if (input.out) {
    return path.isAbsolute(input.out) ? input.out : path.resolve(input.root, input.out);
  }
  const name = `${slugForRoute(input.route)}-${input.theme}.png`;
  return path.resolve(input.root, SCREENSHOT_DIR, name);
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
 * 起应用**之前**先判 `.env`（判据与 `pnpm dev` / 编排器同一份：`env-preflight.mjs`）。
 *
 * 为什么放在起服务之前：这条预检住进 dev server 里，所以缺 `.env` 时截图脚本收到的是
 * 「应用起不来（退出码 1）+ 一段 dev server 的日志尾巴」—— 判据在，但读者要自己从日志里
 * 认出那是 `.env` 的事（ISSUE #6395 的现场）。这里提前问一次，把可行动的那一条直接念出来；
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

/**
 * 应用在不在跑（探一次端口）。
 *
 * @param {string} origin
 * @param {{timeoutMs?: number, fetchImpl?: typeof fetch}} [io]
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
 * 起 dev server 的 spawn 选项里**平台相关**的那一格：POSIX 自建进程组，Windows 不建。
 *
 * 抽成纯函数的理由： detached 是「收尾能否整组回收」的前提（#4816），必须能被正面断言——
 * 真机只有一个平台，光看默认值只跑得了一半判据。平台作为形参传入，两侧都测得到。
 *
 * @param {NodeJS.Platform} platform
 * @returns {boolean}
 */
export function shouldDetachServer(platform) {
  // Windows 上 detached 会另开控制台且无进程组语义，回收走 taskkill /T；POSIX 必须自建组。
  return platform !== "win32";
}

/**
 * 起应用（`scripts/dev.mjs`，与 `pnpm dev` 同一条入口），并等它监上端口。
 *
 * POSIX 上必须自建进程组（`detached`）：收尾 {@link reapDevServer} 走
 * `reap-process.mjs` → `killProcessTree`，它按 ps 读目标 PGID；只有目标在**独立组**里，
 * 才不会命中「与调用者同组禁杀组」的防自杀判据、退化成单杀 leader。否则 dev.mjs 之下的
 * `next dev` / turbopack worker 留成孤儿占着端口，下次截图「复用」到僵尸应用、page.goto
 * 卡到 120s 超时（#4816）。Windows 侧不用（detached 会另开控制台且无组语义），回收走
 * `taskkill /T /F`。口径与 `spawnInGroup` 同一处（§3.1 / 硬规则 3）。
 *
 * @param {{root: string, port: number, timeoutMs: number, fetchImpl?: typeof fetch}} input
 * @returns {Promise<{pid: number, log: () => string}>}
 */
export async function startDevServer(input) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const script = path.join(input.root, "scripts", "dev.mjs");
  const child = spawn(process.execPath, [script, "-p", String(input.port)], {
    cwd: input.root,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    // POSIX 自建进程组：整树回收的前提（见上方说明 / 硬规则 3）。
    detached: shouldDetachServer(process.platform),
  });
  /** @type {string[]} */
  const lines = [];
  /**
   * @param {unknown} chunk
   */
  const collect = (chunk) => {
    const text = String(chunk ?? "");
    for (const line of text.split(/\r?\n/u)) {
      if (line.trim() !== "") {
        lines.push(line);
      }
    }
    /* 只留尾部：dev server 的输出能到几百行，全存着只是占内存。 */
    if (lines.length > 200) {
      lines.splice(0, lines.length - 200);
    }
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const pid = child.pid ?? 0;
  const deadline = Date.now() + input.timeoutMs;
  const origin = `http://127.0.0.1:${input.port}`;
  /* oxlint-disable no-await-in-loop -- 就绪探测是「一次问一次等」的轮询：并发发起
   * 多个探测只会得到同一份答案，且会把 dev server 的首帧编译再挤一遍。 */
  while (Date.now() < deadline) {
    if (await isAppUp(origin, { fetchImpl })) {
      return { pid, log: () => lines.slice(-30).join("\n") };
    }
    if (child.exitCode !== null) {
      throw new Error(
        `应用起不来（退出码 ${String(child.exitCode)}）。最后几行输出：\n${lines.slice(-30).join("\n")}`,
      );
    }
    await sleep(500);
  }
  /* oxlint-enable no-await-in-loop */
  throw new Error(
    `等了 ${String(input.timeoutMs)}ms 应用仍未监听 ${origin}。最后几行输出：\n${lines
      .slice(-30)
      .join("\n")}`,
  );
}

/**
 * 收掉自己起的那棵进程树（硬规则 3：非 TS 宿主一律走 `scripts/reap-process.mjs`）。
 *
 * @param {{root: string, pid: number}} input
 * @returns {string} 回收结果那行文本
 */
export function reapDevServer(input) {
  if (!Number.isInteger(input.pid) || input.pid <= 0) {
    return "";
  }
  // reap 正常秒回（与 standalone-runtime 的 reap 同一预算口径：10s 封挂死）。
  const result = runGateStep(
    process.execPath,
    [path.join(input.root, "scripts", "reap-process.mjs"), String(input.pid), "--force"],
    { cwd: input.root, timeoutMs: 10_000, echo: false },
  );
  return `${result.stdout}${result.stderr}`.trim();
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
async function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 页面就绪后点开某个 selector（#5867）：sidebar view 不是路由，得先点导航项再拍。
 * 走 `locator().first()` 而非 `page.click()` —— strict 模式下同名多项（侧栏与页头
 * 各一枚「模式契约」）会让后者直接报错。
 *
 * @param {{locator: (selector: string) => {first: () => {click: () => Promise<void>}}}} page
 * @param {string} selector
 * @returns {Promise<void>}
 */
export async function clickSelector(page, selector) {
  await page.locator(selector).first().click();
}

/**
 * 这一张图「是不是真界面」的读数（#6470）：骨架标记数 + 可见文本长度。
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
 * 骨架态是有时效的：冷编译的第一趟（本机实测 `/settings` 明暗两态连拍）经常拍到
 * 「还在转圈」，几秒后同一页就渲完了。所以判到骨架再**有上限地**看几次 ——
 * 只有「等也等不动」才算疑似卡住（#6467 那种查询报错导致的永远转圈正是这一档）。
 */
export const BLANK_PROBE_ATTEMPTS = 3;

/**
 * 判「这张图是不是真界面」，骨架态时按 `intervalMs` 再看几次（最多 {@link BLANK_PROBE_ATTEMPTS} 次）。
 *
 * 多等的时间上限是 `(attempts - 1) × intervalMs`（缺省 settle 2000 ⇒ 最多 +4s），
 * 只在「确实还有骨架」时才多等 —— 正常页面第一次就返回。
 *
 * @param {{evaluate: (fn: () => unknown) => Promise<unknown>}} page
 * @param {number} intervalMs 两次探之间的间隔（通常就是 --settle 的值）
 * @param {number} [attempts] 最多看几次
 * @returns {Promise<{blank: boolean, reason: string}>} 最后一次的判定
 */
export async function settleBlankProbe(page, intervalMs, attempts = BLANK_PROBE_ATTEMPTS) {
  let verdict = await probeBlankState(page);
  /* oxlint-disable no-await-in-loop -- 有上限的重探就是「看一次、等一会、再看一次」的语义：
   * 并发发多次只会读到同一刻的 DOM，还会把首屏编译再挤一遍。 */
  for (let taken = 1; taken < attempts && verdict.blank; taken += 1) {
    await sleep(intervalMs);
    verdict = await probeBlankState(page);
  }
  /* oxlint-enable no-await-in-loop */
  return verdict;
}

/**
 * 截一张图。浏览器没装时按既有提示给出安装命令（`e2e/support/preflight-browser.mjs`）。
 *
 * 失败时**不吞现场**（#6470）：`console` / `pageerror` 的 error 级条目收进 `diagnostics`，
 * 由 `main()` 连同 dev server 日志一起念出来。监听必须在 `page.goto()` **之前**挂上 ——
 * 挂在后面就漏掉首帧渲染期的报错（那正是「列表一直转圈」最常见的那一类）。
 *
 * @param {{origin: string, route: string, theme: Theme, out: string, width: number,
 *          height: number, fullPage: boolean, settleMs: number, click?: string | null,
 *          waitFor?: string | null, diagnostics?: string[], probeBlank?: boolean,
 *          chromium?: typeof import("@playwright/test").chromium}} input
 * @returns {Promise<{path: string, blank: {blank: boolean, reason: string}}>} 落盘路径与「是不是真界面」
 */
export async function captureOne(input) {
  const chromium = input.chromium ?? (await import("@playwright/test")).chromium;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: input.width, height: input.height },
      locale: "zh-CN",
    });
    /* 主题走 `next-themes` 的持久化键（storageKey `theme`，见 src/app/ThemeProvider.tsx）：
     * 首帧前就写好 ⇒ 渲染出来就是那一态，不必等用户点切换（§13.12.2 第 1 条要明暗两态）。 */
    await context.addInitScript((theme) => {
      try {
        window.localStorage.setItem("theme", theme);
      } catch {
        /* 隐私模式等场景下写不进去：截到默认态，不当成失败（提示在打印里）。 */
      }
    }, input.theme);
    const page = await context.newPage();
    const sink = input.diagnostics === undefined ? [] : input.diagnostics;
    page.on("console", (message) => {
      if (message.type() === "error") {
        collectBrowserError(sink, `console.error: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => {
      collectBrowserError(sink, `pageerror: ${error.message}`);
    });
    const url = `${input.origin}${input.route}`;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
    try {
      await page.waitForLoadState("networkidle", { timeout: 30_000 });
    } catch {
      /* 应用有长连接（WS / 轮询），「网络空闲」不一定到得了 —— 不当成失败。 */
    }
    /* 等某个具体元素出现（可选）：首屏数据落定往往表现为「某个控件不再转圈」，
     * 而那是应用自己的语义 —— 让调用点点名，比在这里猜「加载完了没」可靠。 */
    if (input.waitFor) {
      await page.waitForSelector(input.waitFor, { timeout: 60_000 });
    }
    /* 点击后再截（#5867）：sidebar view 不是路由，得先点开那枚导航项。 */
    if (input.click) {
      await clickSelector(page, input.click);
    }
    await sleep(input.settleMs);
    /* 判「停在骨架」要在**截图之前**取读数：截完再判，读数与图就不是同一刻的了。
     * 给了 --wait-for 就不判 —— 调用方已经点名了「什么算落定」，那比启发式可靠。 */
    const blank =
      input.probeBlank === true
        ? await settleBlankProbe(page, input.settleMs)
        : { blank: false, reason: "" };
    fs.mkdirSync(path.dirname(input.out), { recursive: true });
    await page.screenshot({ path: input.out, fullPage: input.fullPage });
    await context.close();
    return { path: input.out, blank };
  } finally {
    await browser.close();
  }
}

/**
 * 主流程。
 *
 * @param {{argv?: string[], root?: string, fetchImpl?: typeof fetch}} [io]
 * @returns {Promise<number>} 退出码
 */
export async function main(io = {}) {
  const argv = io.argv ?? process.argv.slice(2);
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  /* MSYS 改写恢复不了时（安装根不叫 Git），不猜 —— 给指向 MSYS_NO_PATHCONV 的
   * 可读报错（ISSUE #4161 的现场：路由被翻成 Windows 路径，导航到非法 URL）。 */
  if (isMsysMangledRoute(args.route)) {
    process.stderr.write(
      `[screenshot] ✗ 路由参数被 Git Bash 的 MSYS 路径转换改写成了 Windows 路径（${args.route}），没法当应用内路由。\n` +
        "[screenshot]   出口任选其一：\n" +
        "[screenshot]   · MSYS_NO_PATHCONV=1 pnpm screenshot /settings\n" +
        "[screenshot]   · 路由以 // 开头（双斜杠不参与转换）：pnpm screenshot //settings\n" +
        "[screenshot]   · 去掉开头斜杠：pnpm screenshot settings\n",
    );
    return 2;
  }
  /* 侧栏 view 名不是路由（ISSUE #6394）：静默 `page.goto()` 拍到的是 404 空态，
   * 而 404 页看起来「渲染正常」、读数不红 —— 那是最坏的形态。已知 view 名 / 侧栏
   * 项名一律拒绝，并念出可复跑的形状；**不替调用方拍板**（不自动改成 --click），
   * 因为 view 到底能不能点到要看当前界面的入口在不在。 */
  const verdict = viewNameVerdict(args.route);
  if (verdict) {
    process.stderr.write(`[screenshot] ✗ ${renderViewNameRejection({ verdict, args })}\n`);
    return 2;
  }
  const root = io.root ?? resolveRepoRoot();
  const port = resolveAppPort(root);
  const origin = `http://127.0.0.1:${port}`;

  /* 两道一次性前置各报各的、都指得到出口（ISSUE #6395）：
   * ① `.env`（上游：应用根本起不来）② 浏览器二进制（下游：起得来但截不了图）。 */
  const envHint = envProblemHint(root);
  if (envHint) {
    process.stderr.write(`${envHint}\n`);
    return 2;
  }

  const browser = await checkBrowserReady();
  if (browser.verdict !== "ready") {
    process.stderr.write(`[screenshot] ✗ 浏览器不可用：\n${describeBrowserMissing(browser)}\n`);
    return 2;
  }

  /** @type {number | null} */
  let startedPid = null;
  /* 自己起的那个 dev server 的日志尾巴（`startDevServer` 的 `log()`）—— 失败时要念它
   * （#6470）。复用已在跑的应用时没有这一段：它的输出去起它的那个终端里。 */
  /** @type {(() => string) | null} */
  let serverLog = null;
  /* 浏览器侧 error 级读数（console.error / pageerror），随截图过程累积。 */
  /** @type {string[]} */
  const browserErrors = [];
  if (await isAppUp(origin, { fetchImpl: io.fetchImpl })) {
    process.stdout.write(`[screenshot] 复用已在跑的应用：${origin}\n`);
  } else {
    if (!args.startServer) {
      process.stderr.write(
        `[screenshot] ✗ 应用没在跑（${origin} 无响应），而 --no-server 表示不要自己起。\n` +
          "[screenshot]   先起应用（pnpm dev 或双击 tools/start/start-web.ps1），再跑本命令。\n",
      );
      return 2;
    }
    process.stdout.write(`[screenshot] 应用没在跑，正在起（scripts/dev.mjs，端口 ${port}）…\n`);
    try {
      const started = await startDevServer({
        root,
        port,
        timeoutMs: args.serverTimeoutMs,
        fetchImpl: io.fetchImpl,
      });
      startedPid = started.pid;
      serverLog = started.log;
      process.stdout.write(`[screenshot] 应用已就绪：${origin}\n`);
    } catch (error) {
      process.stderr.write(
        `[screenshot] ✗ 起应用失败：${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 2;
    }
  }

  const themes = themeList(args.theme);
  /* 一个文件放两态没有意义（第二张会把第一张盖掉）⇒ 给了 --out 就只截一张。 */
  const effectiveThemes = args.out ? themes.slice(0, 1) : themes;
  if (args.out && themes.length > 1) {
    process.stdout.write(
      `[screenshot] 给了 --out ⇒ 只截 ${effectiveThemes[0]} 一张（一个文件放两态会互相盖掉）。\n`,
    );
  }
  /** @type {string[]} */
  const written = [];
  /* 「拍到了骨架/空态」的那些图（#6470）：不报 ✓、最后退 1 —— 骨架图与真界面长得一样，
   * 静默当成功会让人误以为交付截图已达标。 */
  /** @type {string[]} */
  const suspicious = [];
  try {
    /* oxlint-disable no-await-in-loop -- 两态**依次**截：第二态要复用第一态已编译好的
     * 路由（首帧编译是最贵的一段），而且并开两个 chromium 会与 dev server 抢核。 */
    for (const theme of effectiveThemes) {
      const out = outputPathFor({ root, route: args.route, theme, out: args.out });
      process.stdout.write(`[screenshot] 截 ${args.route}（${theme}）…\n`);
      const shot = await captureOne({
        origin,
        route: args.route,
        theme,
        out,
        width: args.width,
        height: args.height,
        fullPage: args.fullPage,
        click: args.click,
        settleMs: args.settleMs,
        waitFor: args.waitFor,
        diagnostics: browserErrors,
        /* 给了 --wait-for 就不判骨架：调用方已经点名了「什么算落定」。 */
        probeBlank: args.waitFor === null,
      });
      const gate = blankAcceptance({
        allowBlank: args.allowBlank,
        blank: shot.blank,
        waitFor: args.waitFor,
      });
      if (gate.text !== null) {
        process.stdout.write(`${gate.text}\n`);
      }
      if (gate.fail) {
        suspicious.push(shot.path);
        continue;
      }
      written.push(out);
      process.stdout.write(`[screenshot] ✓ ${out}\n`);
    }
    /* oxlint-enable no-await-in-loop */
  } catch (error) {
    /* 失败时把**已经抓到的现场**一起念出来（#6470）：dev server 日志 + 浏览器 error 级。
     * 此前这里只有一句 playwright 的 timeout —— 「路由写错 / 停在骨架 / 后端报错」三者
     * 在读者眼里完全一样，只能自己从头查。 */
    process.stderr.write(
      `${describeCaptureFailure({
        browserErrors,
        message: error instanceof Error ? error.message : String(error),
        route: args.route,
        /* `startDevServer().log()` 返回的是拼好的多行文本；诊断面的边界收的是**行数组**
         * （`tailLines` 要按行数配额），所以在这里切一次。 */
        serverLog: serverLog === null ? null : serverLog().split(/\r?\n/u),
      })}\n`,
    );
    return 1;
  } finally {
    if (startedPid !== null) {
      process.stdout.write(
        `[screenshot] 收掉自己起的应用：${reapDevServer({ root, pid: startedPid })}\n`,
      );
    }
  }

  if (suspicious.length > 0) {
    process.stderr.write(
      `[screenshot] ✗ 有 ${String(suspicious.length)} 张图疑似不是真界面（骨架/空态），不给成功读数：\n${suspicious
        .map((file) => `  ${file}`)
        .join("\n")}\n` +
        "[screenshot]   图已落盘，可以先打开看一眼；把它们做成交付截图要走上面「下一步」那三条。\n",
    );
    return 1;
  }

  process.stdout.write(
    `\n[screenshot] 上传到诉求单（把 <单号> 与 <路径> 换掉）：\n${written
      .map(
        (file) =>
          `  pnpm exec cnb issues upload-image --repo moon-read/comfy-app-t3 --file "${file}" --number <单号>`,
      )
      .join("\n")}\n`,
  );
  return 0;
}

const isEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isEntry) {
  try {
    process.exit(await main());
  } catch (error) {
    const detail = error instanceof Error ? (error.stack ?? String(error)) : String(error);
    process.stderr.write(`[screenshot] ${detail}\n`);
    process.exit(1);
  }
}
