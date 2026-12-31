/* sequential-await: 候选端口逐个真绑定探测，并发探测会互撞同一端口（顺序才是探测语义） */
/**
 * 800 槽路径哈希**撞槽**（承接单 7189）的归属判据与出口。
 *
 * 端口推导把检出路径哈希进 3200~3999 的 800 个槽（`app-port.mjs` / `single_instance.rs`，
 * 四语言同一条公式）。两份不同检出落进同一槽时端口相同，第二个检出的现场是
 * 「双击起不来」或「就绪探测命中别家的服务」—— 本模块只做两件事：
 *
 *   · **判据**：主端口被 `foreign` 占用时，看占位者的命令行是谁（`classifyForeignPortOccupant`）
 *     —— 另一份检出的应用服务 / 另一个 Next 应用服务 / 其它程序；
 *   · **出口**：不抢、不杀（多检出保护 §1.4），把撞槽说清楚并给一个实测空闲的候选端口
 *     （`suggestFreePortNear`），由调用方落进错误文案（`describePortCollision`）。
 *
 * 推导公式本身不改（四语言与共享向量 `tests/fixtures/app-port-vectors.json` 保持同源）：
 * 自动改端口会让壳 / 启动页 / Playwright 各自算出不同的端口，代价是另一套协调机制；
 * 快速失败 + 一条 `.env` 出口才是可行动的那个答案。
 */
import net from "node:net";
import process from "node:process";

import { APP_DEV_SCRIPT_MARKER, APP_START_SCRIPT_MARKER } from "./orchestrator.mjs";
import { listeningPidsOnPort, processCommandLines } from "./procs.mjs";

/** 占位者分类（对外只读，纯字符串常量）。 */
export const PORT_OCCUPANT_KIND = {
  /** 本检出自己的应用服务（命令行含本检出根 + 应用服务形状）。 */
  ownApp: "own-app",
  /** 另一份检出的应用服务（命令行含另一检出根 + scripts/dev.mjs|start.mjs）。 */
  otherCheckoutApp: "other-checkout-app",
  /** 另一个 Next 应用服务（next dev|start / next-server，命令行里未必看得出检出根）。 */
  otherAppServer: "other-app-server",
  /** 其它程序。 */
  otherProgram: "other-program",
};

/** @param {string} value */
const normPathText = (value) => value.replaceAll("\\", "/").toLowerCase();

/**
 * 命令行是否为本仓库应用服务的自证（原在 `port-reap.mjs`，随撞槽判据收进本模块，
 * `port-reap.mjs` 原样再导出以保住既有导出面）。
 *
 *  `pidBelongsToRoot` 只回答「命令行里有没有出现过检出根路径」——`node_modules`、
 *  缓存路径、用户传进来的相对路径参数都会带出检出根，于是「别的程序恰好从本检出
 *  目录启动」与「本检出上次留下的 dev server」在旧判据下不可区分，而两者的正确
 *  动作完全相反。这里再加一层：**跑的是本仓库的应用服务脚本或 next CLI**。
 *
 *  形状来自实测的链路：编排器起服务是 `pnpm dev -p N -H 127.0.0.1`
 *  接着 node 起 scripts/dev.mjs，再由它经 pnpm exec 起 next dev --turbopack
 *  → `node …/next/dist/bin/next dev` → `next-server`。端口上的监听者可能是其中
 *  任意一层，因此三种形状都认（都要求命令行含检出根路径）。
 *  @param {string} cmdline @param {string} [root] @returns {boolean} */
export function isAppDevServerCmdline(cmdline, root = process.cwd()) {
  const text = normPathText(cmdline);
  const base = normPathText(root).replace(/\/+$/, "");
  if (!text || !base || !text.includes(base)) {
    return false;
  }
  if (text.includes(`${base}/scripts/${APP_DEV_SCRIPT_MARKER}`)) {
    return true;
  }
  if (text.includes(`${base}/scripts/${APP_START_SCRIPT_MARKER}`)) {
    return true;
  }
  /* Windows 的命令行会把脚本路径整个加引号：node 起 next 的 JS bin 时是
   * `node "…\bin\next" dev --turbopack`——`next` 与 `dev` 之间隔了一个收尾引号。
   * 此前 `\s+` 前不容许引号，这一最常见形态被卡在正则外（现场：端口被
   * 裸 next dev 占着、`pnpm dev` 报 EADDRINUSE，归属读数却报「无实例」）。
   * `["']?` 容许这个收尾引号；`dev|start` 后仍要 `\b`，`next devtools` /
   * `next startup` 这类不会误中。 */
  if (/next(?:\.cmd|\.ps1)?["']?\s+(?:dev|start)\b/.test(text)) {
    return true;
  }
  return false;
}

/**
 * 命令行是否属于本检出的开发实例进程形态（总览归属与回收前复核共用）。
 *
 * 在 `isAppDevServerCmdline`（dev / start / next CLI）之上补上编排器
 * `scripts/dev-launcher.mjs`：它本身不监听端口，但在 `dev:status` 里属于本检出的
 * 开发实例并计入常驻内存。只有根路径、却既不是应用服务也不是编排器的进程
 * （如命令行参数里带检出路径的 `rg.exe`、编辑器）不算实例，也不得进入回收面。
 * @param {string} cmdline @param {string} root @returns {boolean}
 */
export function isAppInstanceCmdline(cmdline, root) {
  const text = normPathText(cmdline);
  const base = normPathText(root).replace(/\/+$/, "");
  if (!text || !base || !hasRootBoundary(text, base)) {
    return false;
  }
  if (isAppDevServerCmdline(cmdline, root)) {
    return true;
  }
  const needle = `${base}/scripts/dev-launcher.mjs`;
  let at = text.indexOf(needle);
  while (at !== -1) {
    const next = text.charAt(at + needle.length);
    if (next === "" || next === '"' || next === "'" || /\s/.test(next)) {
      return true;
    }
    at = text.indexOf(needle, at + 1);
  }
  return false;
}

/** 命令行文本里出现检出根且后一位是路径边界（前缀兄弟检出不算）。
 * @param {string} text @param {string} base @returns {boolean} */
function hasRootBoundary(text, base) {
  let at = text.indexOf(base);
  while (at !== -1) {
    const next = text.charAt(at + base.length);
    if (next === "" || next === "/") {
      return true;
    }
    at = text.indexOf(base, at + 1);
  }
  return false;
}

/* 另一检出的启动脚本根：命令行里出现 `<别的根>/scripts/dev.mjs|start.mjs`。
 * Windows 盘符形态与 POSIX 形态分列（`/` 路径里含空格时不硬猜，落 otherAppServer）。 */
const CHECKOUT_APP_WIN_RE = /(?<root>[a-z]:\/[^"]*?)\/scripts\/(?:dev|start)\.mjs(?=$|[\s"'])/;
const CHECKOUT_APP_POSIX_RE = /(?<root>\/[^"'\s]*?)\/scripts\/(?:dev|start)\.mjs(?=$|[\s"'])/;
/* 另一检出 next bin 的检出根：`<根>/node_modules/(.pnpm/<pkg>/node_modules/)?next/`。 */
const NEXT_BIN_WIN_RE =
  /(?<root>[a-z]:\/[^"]*?)\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?next\//;
const NEXT_BIN_POSIX_RE =
  /(?<root>\/[^"'\s]*?)\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?next\//;
const NEXT_DEV_START_RE = /next(?:\.cmd|\.ps1)?["']?\s+(?:dev|start)\b/;

/**
 * 给 `foreign` 占位者的命令行定性（**判据**：占端口上的是不是另一个检出）。
 *
 * 返回纯数据（不碰进程），方便单测直接钉边界；`otherRoot` 只在从命令行里认得出
 * 另一检出根时给出，认不出时为 `null`（文案不许猜）。
 * @param {string} cmdline 占位进程的命令行（拿不到时传空串）
 * @param {string} [root] 本检出根（命令行恰好是本检出自己的应用服务时不算「另一个检出」）
 * @returns {{ kind: string, otherRoot: string | null }} */
export function classifyForeignPortOccupant(cmdline, root = "") {
  const text = normPathText(String(cmdline));
  const base = normPathText(String(root)).replace(/\/+$/, "");
  const scriptMatch = text.match(CHECKOUT_APP_WIN_RE) ?? text.match(CHECKOUT_APP_POSIX_RE);
  if (scriptMatch) {
    const scriptRoot = /** @type {string} */ (scriptMatch[1]).replace(/\/+$/, "");
    if (scriptRoot) {
      if (scriptRoot === base) {
        return { kind: PORT_OCCUPANT_KIND.ownApp, otherRoot: null };
      }
      return { kind: PORT_OCCUPANT_KIND.otherCheckoutApp, otherRoot: scriptRoot };
    }
  }
  if (NEXT_DEV_START_RE.test(text) || text.includes("next-server")) {
    const binMatch = text.match(NEXT_BIN_WIN_RE) ?? text.match(NEXT_BIN_POSIX_RE);
    const otherRoot = binMatch ? /** @type {string} */ (binMatch[1]).replace(/\/+$/, "") : "";
    if (otherRoot && base && otherRoot === base) {
      return { kind: PORT_OCCUPANT_KIND.ownApp, otherRoot: null };
    }
    return {
      kind: PORT_OCCUPANT_KIND.otherAppServer,
      otherRoot: otherRoot || null,
    };
  }
  return { kind: PORT_OCCUPANT_KIND.otherProgram, otherRoot: null };
}

/** 拿命令行做预览（超长截断，免得把一整行日志糊到错误面板上）。
 * @param {unknown} cmdline */
function previewCmdline(cmdline) {
  const text = String(cmdline ?? "")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (text.length <= 180) {
    return text;
  }
  return `${text.slice(0, 179)}…`;
}

/**
 * 撞槽给用户的**出口文案**（多行：现状 + 命令行证据 + 可行动作）。
 * @param {{ port: number,
 *           occupant: { kind?: string, pids?: number[], cmdline?: string, otherRoot?: string | null },
 *           suggestion?: number | null }} input
 * @returns {string} */
export function describePortCollision({ port, occupant, suggestion = null }) {
  const kind = occupant.kind ?? PORT_OCCUPANT_KIND.otherProgram;
  const pids =
    Array.isArray(occupant.pids) && occupant.pids.length > 0 ? occupant.pids.join(", ") : "";
  const otherRoot = occupant.otherRoot ? `（检出 ${occupant.otherRoot}）` : "";
  if (kind === PORT_OCCUPANT_KIND.ownApp) {
    return [
      `端口 ${port} 已被本检出的应用服务占用（PID ${pids || "未知"}）——同一端口同时只能有一个服务。`,
      "出口：结束占用该端口的进程后再启动。",
    ].join("\n");
  }
  const who =
    kind === PORT_OCCUPANT_KIND.otherCheckoutApp
      ? `另一份检出的应用服务${otherRoot}（PID ${pids || "未知"}）`
      : kind === PORT_OCCUPANT_KIND.otherAppServer
        ? `另一个 Next 应用服务${otherRoot}（PID ${pids || "未知"}）`
        : `其它程序（PID ${pids || "未知"}）`;
  const cmd = previewCmdline(occupant.cmdline);
  const situation = [
    `端口 ${port} 已被${who}占用：派生端口由检出路径哈希固定在 3200~3999 的 800 个槽里，不同检出可能撞进同一槽（撞槽）；第二个检出不能往同一端口起服务（会起不来，或就绪探测命中别家的服务）。`,
    ...(cmd ? [`占用者命令行：${cmd}`] : []),
  ].join("\n");
  const exit =
    typeof suggestion === "number"
      ? `出口：在本检出 .env 写一行 COMFYAPP_PORT=${suggestion}（实测当前空闲）后重启。`
      : "出口：在本检出 .env 写一行 COMFYAPP_PORT=<1~65535 内的空端口> 后重启。";
  return `${situation}\n${exit}`;
}

/** 试着在回环地址上绑定一个端口，用来判断「这个候选端口此刻空闲吗」。
 * @param {number} port @param {string} [host] @returns {Promise<boolean>} */
export async function canBindLoopbackPort(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => {
      resolve(false);
    });
    probe.listen({ port, host, exclusive: true }, () => {
      probe.close(() => {
        resolve(true);
      });
    });
  });
}

/** 在撞槽端口附近找一条实测空闲的候选端口（从 +3 起：+1/+2 是 Next 顺延位，一起避开）。
 * @param {number} port @param {{ probe?: (candidate: number) => boolean | Promise<boolean>,
 *                                 limit?: number }} [options]
 * @returns {Promise<number | null>} 找不到返回 null（文案退化为「填一个空端口」） */
export async function suggestFreePortNear(port, { probe = canBindLoopbackPort, limit = 40 } = {}) {
  for (let offset = 3; offset < limit; offset += 1) {
    const candidate = port + offset;
    if (candidate > 65_535) {
      break;
    }
    if (await probe(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * 直连入口（`pnpm dev` / `pnpm start`）起 Next 之前的撞槽预检。
 *
 * 与编排器那一路的分工：编排器走 `reconcilePort` + `portOwnershipVerdict`（有会话锚点、
 * 能分清 own/foreign）；直连入口没有那套归属，只要端口上已有监听者就如实报出来
 * （本检出自己的服务也照样点明「已在运行」，别冒充撞槽）。
 *
 * **探测不可用一律放行（返回 null）**：这是便利预检，不能把启动挡在探测命令坏掉上；
 * 真撞了端口时 Next 仍会自己报 EADDRINUSE。`ProbeUnavailableError` 的 fail-closed
 * 口径（编排器 / `runningAppInstances`）不因这里放开。
 * @param {{ port: number, root: string,
 *           listeningPids?: (port: number) => Promise<number[]>,
 *           readCommandLines?: (pids: number[]) => Promise<Map<number, string>>,
 *           suggest?: (port: number) => Promise<number | null> }} input
 * @returns {Promise<string | null>} null = 放行；否则是给用户的多行说明 */
export async function portCollisionNotice({
  port,
  root,
  listeningPids = listeningPidsOnPort,
  readCommandLines = processCommandLines,
  suggest = suggestFreePortNear,
}) {
  let pids;
  try {
    pids = await listeningPids(port);
  } catch {
    return null;
  }
  if (!Array.isArray(pids) || pids.length === 0) {
    return null;
  }
  let lines = new Map();
  try {
    lines = await readCommandLines(pids);
  } catch {
    /* 命令行拿不到：按「其它程序」报出占位 PID，仍比静默让 Next 撞 EADDRINUSE 清楚。 */
  }
  const cmdline = lines.get(pids[0]) ?? "";
  const own = pids.some((pid) => isAppDevServerCmdline(lines.get(pid) ?? "", root));
  const classification = own
    ? { kind: PORT_OCCUPANT_KIND.ownApp, otherRoot: null }
    : classifyForeignPortOccupant(cmdline, root);
  let suggestion = null;
  if (classification.kind !== PORT_OCCUPANT_KIND.ownApp) {
    try {
      suggestion = await suggest(port);
    } catch {
      suggestion = null;
    }
  }
  return describePortCollision({
    port,
    occupant: { ...classification, pids, cmdline },
    suggestion,
  });
}

/**
 * 编排器出口（`dev-launcher.mjs` 主文件守着 `max-lines` 硬闸，撞槽收尾收在这里）：
 * 把主端口被占变成一条 error 状态 + 可行动文案（`staleShell` 经 launch-status
 * 落进启动页，双击链路由启动页显示多行错误）；不抢不杀，直接快速失败。
 * @param {{ port: number, pids: number[], cmdline: string, kind: string,
 *           otherRoot: string | null }} occupant `reconcilePort` 的 `blocked`
 * @param {{ log: (m: string, l?: import("./log.mjs").LogLevel) => void,
 *           status: (phase: string, progress: number, message: string,
 *                    extra?: Partial<import("./orchestrator.mjs").LaunchStatusPayload>) => void,
 *           reportTimeline: () => void }} ctx 编排器的日志 / 状态 / 时间线出口
 * @param {{ suggest?: (port: number) => Promise<number | null> }} [options]
 * @returns {Promise<number>} 退出码（恒 1，调用方直接 return） */
export async function reportPortCollision(
  occupant,
  { log, status, reportTimeline },
  { suggest = suggestFreePortNear } = {},
) {
  const { port } = occupant;
  const suggestion = await suggest(port).catch(() => null);
  const notice = describePortCollision({ port, occupant, suggestion });
  log(notice, "ERROR");
  reportTimeline();
  status("error", 1, `端口 ${port} 被占用，未启动服务（见操作提示）`, {
    error: true,
    staleShell: notice,
  });
  return 1;
}
