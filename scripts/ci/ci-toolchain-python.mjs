#!/usr/bin/env node
/**
 * Python 候选名与启动参数 —— 与 `src/lib/process/python-candidates.ts` 同口径。
 *
 * 这里**不 import 那个文件**（理由见文件头：这一步要在「Node 模块链还没被证明可用」
 * 的机器上跑）。两份文本由 `tests/ci-toolchain/python-engines-and-rust.test.ts` 逐项对账 ——
 * 漂了那一侧就红，而不是等到下一次流水线跑出一次看不懂的红。
 */
const PY_CANDIDATES =
  process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"];
/** 裸 `py` 是「列出已装版本」并退非零，必须带 `-3`。 */
const PY_PROBE_ARGS = /** @type {Record<string, string[]>} */ ({
  py: ["-3", "--version"],
});

/**
 * 自托管构建节点的 Python **解析与安装**：候选探测、三条真装通道、「装完必须复验」。
 *
 * 从 `scripts/ci/ci-toolchain-selfcheck.mjs` 拆出来（规范 §12.6 R5 的同一取向：那一份涨到
 * 900 行以上，而这一层是**机制**、留着的那一份是**编排与打印**）。拆的边界按职责，
 * 不按长度：本文件只回答「这台机器上哪个解释器能跑」「弄不到时怎么把它弄到手」，
 * 而「这台机器够不够跑门禁链」的判据与话术仍在 selfcheck 里。
 *
 * ## 为什么是三条通道，而不是一句 `winget install`
 *
 * 上游那几笔把 `winget` 那条路修得很扎实（入口按**一串落点**找、`--scope user` →
 * `--scope machine` 两条都试），但它的失败模式**不是「没找到它」，而是它自己装不成**：
 * 仓库没有与 `msstore` 源达成协议 ⇒ 交互式询问被非交互宿主读成「否」；
 * `--scope user` 走 `msstore` 源时要 `--accept-msstore-source-agreements`，而那
 * **要管理员**（`--silent` 下起不来）。这些形态与「这台机压根没装」在日志里逐字同形，
 * 而处置是两件事 —— 只留「平台侧人工动作」一条出口时，连「装了但没进 PATH」那一档
 * 都还没被排除。
 *
 * 所以按序三条，找到一条能用的就停：
 *
 *   1. `winget`（一串落点 + 两个 scope，实现来自本文件的 `installViaWinget`）；
 *   2. `scoop install python`（开发机常见，按用户、无管理员）；
 *   3. **按需下载官方 embed 包解到检出本地**（`python-embeded/`，**固定版本号**）——
 *      这台节点上唯一真跑通过的一条：zip 解出来就在那儿，不碰系统、不需要管理员、
 *      不依赖任何包管理器。本仓只需要解释器本身（`zipfile` / `json` 都是标准库），
 *      所以 embed 包**不带 pip** 也不影响。
 *
 * 固定版本号是刻意的：取 `latest` 会让同一个提交在两台节点上装出两个不同的 Python，
 * 而这一步的读数（`== python ==` 那行版本号）是要拿来比对的。三条各自的断点写进
 * `attempts` 逐条打印，不糊成一句「装不上」——那正是前几轮「红得指不出真因」的形态。
 *
 * ## 「装上了」不等于「能用了」
 *
 * 安装器报成功、而解释器仍然起不来（解压坏了、杀软拦了、PATH 还没生效）都是真有的形态，
 * 而下一个人读的是 `== python ==` 那行的版本号。所以**复验不采信安装器的退出码** ——
 * 调用方装完一律回到 `findPython()` 再探一遍。
 *
 * ## 只用 `node:child_process` / `node:fs` / `node:path`
 *
 * 与 `ci-toolchain-selfcheck.mjs` 同一条硬约束：这一步是**流水线第一步**，宿主机上 Node
 * 版本不对、模块加载崩掉时报错会落在一句 `Cannot find module` 上，而那时真正要回答的
 * 「这台机器上有什么」一个都没答。所以这里**不 import 任何仓库内模块**。
 */

import fs from "node:fs";
import path from "node:path";
import {
  currentAccount,
  downloadFile,
  findExeUnder,
  findExeUnderAllRoots,
  firstLine,
  installPythonPosix,
  listDirectories,
  pythonInstallRoots,
  run,
  unzipArchive,
  viaEmbed,
  viaScoop,
  wingetAtStandardLocation,
  wingetCandidates,
  PYTHON_EMBED_VERSION,
} from "./ci-toolchain-python-support.mjs";

/** @typedef {{ok: boolean, out: string}} RunResult */

export { currentAccount, pythonInstallRoots };

export function pythonForensics({
  env = process.env,
  account = currentAccount(),
  existing = (/** @type {string} */ p) => fs.existsSync(p),
  listDirs = listDirectories,
} = /** @type {{ env?: Record<string, string | undefined>, account?: string, existing?: (p: string) => boolean, listDirs?: (p: string) => string[] }} */ ({})) {
  const lines = ["---- python 探测现场（供定位，非报错）----"];
  lines.push(`执行账号: ${account}`);
  lines.push("PATH 条目:");
  for (const entry of String(env["PATH"] ?? "")
    .split(path.delimiter)
    .filter(Boolean)) {
    lines.push(`  ${entry}`);
  }
  const hits = [];
  for (const root of pythonInstallRoots(env, listDirs)) {
    if (existing(root)) {
      hits.push(...listDirs(root));
    }
  }
  lines.push("常见安装位置在盘上的（有则说明装过、只是这个账号 PATH 里没有）:");
  if (hits.length === 0) {
    lines.push("  （一个都没找到 —— 更像「这台机真的没装」）");
  } else {
    for (const hit of hits) {
      lines.push(`  ${hit}`);
    }
  }
  lines.push("----------------------------------------");
  return lines;
}

/**
 * 缺 Python 时按序试**三条真装通道**并**就地装**（Windows / POSIX 各一套）。
 *
 * 头注见本文件开头：「为什么是三条通道」与「装完必须复验」。
 *
 * @param {{run?: (cmd: string, args: string[]) => RunResult,
 *          env?: Record<string, string | undefined>,
 *          platform?: NodeJS.Platform,
 *          existing?: (p: string) => boolean,
 *          findExe?: (env: Record<string, string | undefined>) => string | null,
 *          mkdir?: (p: string) => void,
 *          download?: (url: string, dest: string) => void,
 *          unzip?: (zip: string, dest: string) => void,
 *          cwd?: string,
 *          listDirs?: (p: string) => string[],
 *          findExeUnder?: (root: string) => string | null}} [options]
 * @returns {{installed: boolean, path: string | null, reason: string | null,
 *            channel?: string | null, attempts?: string[]}}
 */
export function installPython({
  run: runCmd = run,
  env = process.env,
  platform = process.platform,
  existing = (/** @type {string} */ p) => fs.existsSync(p),
  /* 「装完找解释器」这一步读真 fs。给它一个注入面：真实现扫安装根，
   * 判据里注入一个**确定**的替身 —— 否则「探过哪两条 scope」会取决于
   * 跑判据的那台机器上碰巧有没有装 Python（本文件最初就踩了这格）。 */
  findExe = findExeUnderAllRoots,
  /* 「在某个 root 下找一个解释器」—— 与上面那个是**两层**：`findExe` 回答
   * 「这台机器上有没有」（扫全部安装根），这个回答「这个目录下有没有」。
   * `scoop` 通道按落点逐个问它，所以它**必须**是一个独立注入面：
   * 少了它，那一半会绕过 `findExe` 直取模块实现去读真 fs，判据的结论于是
   * 又变成「跑判据那台机器上碰巧有什么」。 */
  findExeUnder: findUnder = findExeUnder,
  listDirs = listDirectories,
  mkdir = (/** @type {string} */ p) => fs.mkdirSync(p, { recursive: true }),
  download = downloadFile,
  unzip = unzipArchive,
  cwd = process.cwd(),
} = {}) {
  /* 非 Windows：只有**认得出**包管理器时才动手，认不出就如实说「请自行安装」——
   * 猜一个可能不存在的包管理器（或替人 `sudo`）比不打这一枪更糟：无人值守的流水线里
   * 一次权限提示就是一次挂死，而本地开发机上「装一个系统 Python」不该由测试入口替人决定。 */
  if (platform !== "win32") {
    return installPythonPosix({ run: runCmd, platform, findPython });
  }
  /* **按序三条通道**，找到一条能用的就停（ 第三轮）。为什么不是一句
   * `winget install`：实测这台节点上它按用户装走不通（msstore 源没达成协议 /
   * `--accept-msstore-source-agreements` 要管理员），而只留「平台侧人工动作」
   * 一条出口时，连「装了但没进 PATH」那一档都还没被排除。三条各自把断点写进
   * `attempts` 逐条打印，不糊成一句「装不上」。 */
  const attempts = [];
  for (const channel of [
    () =>
      viaWinget({
        run: runCmd,
        env,
        platform,
        findExe,
        findExeUnder: findUnder,
        impl: installViaWinget,
        listDirs,
        existing,
      }),
    () => viaScoop({ run: runCmd, env, existing, findExeUnder: findUnder }),
    () => viaEmbed({ env, existing, mkdir, download, unzip, cwd }),
  ]) {
    const result = channel();
    attempts.push(result.reason ?? "(无说明)");
    if (result.path) {
      return { ...result, installed: true, attempts };
    }
  }
  return {
    installed: false,
    path: null,
    channel: null,
    reason: `三条通道都没装出可用的解释器：${attempts.join("；")}`,
    attempts,
  };
}

/**
 * 通道 1：`winget`（能过就走它，最省事）。实现是上游那一套 —— 按**一串落点**找
 * `winget`、再按 `user` / `machine` 两个 scope 各试一次；本函数只把它包成「通道」
 * 的形状（`{path, channel, reason}`），逻辑不重写。
 *
 * @param {{run: (cmd: string, args: string[]) => {ok: boolean, out: string},
 *          env: Record<string, string | undefined>,
 *          platform: NodeJS.Platform,
 *          findExe: (env: Record<string, string | undefined>) => string | null,
 *          findExeUnder: (root: string) => string | null,
 *          listDirs: (p: string) => string[],
 *          existing: (p: string) => boolean,
 *          impl: (input: {run: (cmd: string, args: string[]) => RunResult,
 *                          env: Record<string, string | undefined>,
 *                          platform: NodeJS.Platform,
 *                          findExe: (env: Record<string, string | undefined>) => string | null,
 *                          findExeUnder: (root: string) => string | null,
 *                          listDirs: (p: string) => string[],
 *                          existing: (p: string) => boolean}) => {installed: boolean,
 *                                                            path: string | null,
 *                                                            reason: string | null}}} ctx
 */
function viaWinget({
  run: runCmd,
  env,
  platform,
  findExe,
  findExeUnder: findUnder,
  impl,
  listDirs,
  existing,
}) {
  const r = impl({
    run: runCmd,
    env,
    platform,
    findExe,
    findExeUnder: findUnder,
    listDirs,
    existing,
  });
  return {
    path: r.path,
    channel: "winget",
    reason: r.path ? null : (r.reason ?? "winget 通道未给出原因"),
  };
}

/**
 * 上游那段 winget 安装逻辑 —— 名字带 `installViaWinget` 是为了让「通道壳 ⇄ 实现」
 * 的关系在调用点一眼看得出来（`installPython` 的 `impl: installViaWinget`）。
 *
 * @param {{run: (cmd: string, args: string[]) => {ok: boolean, out: string},
 *          env: Record<string, string | undefined>,
 *          findExe: (env: Record<string, string | undefined>) => string | null,
 *          findExeUnder: (root: string) => string | null,
 *          listDirs?: (p: string) => string[],
 *          existing?: (p: string) => boolean}} input
 * @returns {{installed: boolean, path: string | null, reason: string | null}}
 */
function installViaWinget({
  run: runCmd,
  env,
  findExe,
  findExeUnder: findUnder,
  listDirs = listDirectories,
  existing = (/** @type {string} */ p) => fs.existsSync(p),
}) {
  /**
   * 判一个候选路径在不在盘上 —— 读不动（别人的 profile 常常权限不足）与不存在
   * 都当没有，不抛。落点是一串，这一步要逐个问。
   *
   * @param {string} p
   */
  const existsOnDisk = (p) => {
    try {
      return existing(p);
    } catch {
      return false;
    }
  };

  const winget = runCmd("winget", ["--version"]).ok
    ? "winget"
    : /* `winget` 常年在盘上却**不在这个会话的 PATH 上** —— `WindowsApps` 那条
       * 按用户追加的路径要新会话才生效，而构建步骤是一个刚落地的会话。
       * 所以除了 PATH 还要按落点再找一遍，找到就用绝对路径起它。
       * **落点是一串而不是一个**：winget 按用户装，而构建账号（实测是
       * `NT AUTHORITY\\SYSTEM`）的 profile 里结构上不可能有它 —— 只探本账号会把
       * 「找错 profile」报成「这台机没有 winget」。见 {@link wingetCandidates}。 */
      (wingetCandidates(env, listDirs).find((p) => existsOnDisk(p)) ?? null);
  if (!winget) {
    return {
      installed: false,
      path: null,
      reason:
        "winget 不在 PATH 上，也不在任何一个落点上（本账号 / 其他账号 / 各盘 " +
        "%ProgramFiles% 的 WindowsApps）—— 这台节点没有可用的自动安装入口",
    };
  }
  const tried = [];
  for (const scope of ["user", "machine"]) {
    const r = runCmd(winget, [
      "install",
      "--id",
      "Python.Python.3.12",
      "--scope",
      scope,
      "--silent",
      "--accept-package-agreements",
      "--accept-source-agreements",
    ]);
    if (!r.ok) {
      tried.push(`--scope ${scope} 失败（${firstLine(r.out)}）`);
      continue;
    }
    const found =
      findExe(env) ??
      /* 机器级安装会把解释器放到 Program Files，而**这个进程的 PATH 是安装前的** ——
       * 按安装根找不到时再按 winget 的链接目录找一次，别把刚装好的读成没装。
       *
       * ⚠️ **这一档走注入的 `findExeUnder`，不许直呼模块实现**：直呼等于在这条
       * 路径上留了**第二个通到真 fs 的口** —— 前面刚补齐的两层接缝（`findExe` /
       * `findExeUnder`）只堵住了各自的调用点，这一处漏掉的话，判据的结论仍然
       * 取决于「跑判据那台机上碰巧有没有 Python」。实测复现：造一个 winget 链接
       * 目录下**真有** `python.exe` 的形态，两个接缝**都**注入 `() => null` 之后
       * 仍然是 `installed: true`（path 指向那个真文件）。 */
      findUnder(path.join(env["LOCALAPPDATA"] ?? "", "Microsoft", "WinGet", "Links"));
    if (found) {
      return { installed: true, path: found, reason: null };
    }
    tried.push(`--scope ${scope} 报成功，但安装根下找不到解释器`);
  }
  return {
    installed: false,
    path: null,
    reason: `winget 两条 scope 都试过，仍没拿到可用解释器：${tried.join("；")}`,
  };
}

/**
 * 官方 embed 包的固定版本号。
 *
 * 刻意**不取 latest**：这一步的读数（`== python ==` 那行的版本号）是要在两次构建之间
 * 比对的，而「某天 latest 换了」会让同一个提交在两台节点上装出两个不同的 Python。
 */

/**
 * @param {{
 *   run?: (cmd: string, args: string[]) => RunResult,
 *   notes?: string[],
 *   candidates?: string[],
 *   probeArgs?: Record<string, string[]>,
 * }} [opts]
 * @returns {{ command: string, path: string | null, version: string } | null}
 */
export function findPython({
  run: runCmd = run,
  notes = /** @type {string[]} */ ([]),
  /* 探哪几个候选、每个带什么参数 —— 两个注入面，默认就是本模块那份唯一口径。
   * 存在的理由有一个具体调用方：`scripts/lib/python-probe.mjs` 要**逐个**候选问
   * 「这个命令起不起得来」，而 `findPython` 的语义是「挑第一个能用的就停」。
   * 与其在那边再写一份 spawnSync 包装（＝同一个问题两张候选表，正是
   * 第二轮红过的形态），不如把「探谁、怎么探」提成入参，两点共用同一份实现。 */
  candidates = PY_CANDIDATES,
  probeArgs = PY_PROBE_ARGS,
} = {}) {
  for (const name of candidates) {
    const args = probeArgs[name] ?? ["--version"];
    const r = runCmd(name, args);
    if (r.ok) {
      return { command: name, path: null, version: r.out };
    }
    // 「在盘上但起不来」只说一句：它与「压根没装」的处置不同（换探测方式 vs 去装）。
    if (r.out) {
      notes.push(`${name} 在盘上但起不来（${r.out.split("\n")[0]}）`);
    }
  }
  return null;
}

export {
  PYTHON_EMBED_VERSION,
  downloadFile,
  findExeUnder,
  findExeUnderAllRoots,
  installPythonPosix,
  viaEmbed,
  viaScoop,
  wingetAtStandardLocation,
  wingetCandidates,
};
