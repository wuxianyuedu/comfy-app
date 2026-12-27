#!/usr/bin/env node
/**
 * ci-toolchain-python-support.mjs —— Python 探测/安装支撑（从 ci-toolchain-python.mjs 拆出）。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { currentAccount, firstLine, listDirectories, walk } from "./ci-toolchain-python-parts.mjs";

export { currentAccount, firstLine, listDirectories };

/**
 * 跑一条命令的**注入面**（形状与 selfcheck 的 `run()` 逐字相同，但不共享 —— 两端都要
 * 能独立加载）。
 *
 * @typedef {{ok: boolean, out: string}} RunResult
 */
/**
 * @typedef {{run: (cmd: string, args: string[]) => RunResult}} RunCtx
 */

/**
 * 跑一条命令，返回 `{ ok, out }`；`ok` 判的是**退出码为 0**，不是「有没有抛」。
 *
 * 与 selfcheck 的同名函数是**两份**（本模块刻意不 import 它，见文件头）：都是
 * `spawnSync` 的十行包装，共享的收益比不上「这一步必须在 Node 模块链还没被证明可用的
 * 机器上也能加载」这条约束。
 *
 * @param {string} cmd
 * @param {string[]} args
 * @returns {RunResult}
 */
export function run(cmd, args) {
  /* 预算（）：探针与装解释器都走这里（安装是分钟级）给 600s。**保留裸
   * `spawnSync` 不迁 `runGateStep`**：本文件头那条硬约束 —— 流水线第一步不许
   * import 任何仓库内模块（launcher-core 会拖进 src/lib 的 TS 模块图）。 */
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 600_000 });
  const out = `${r.stdout}${r.stderr}`.trim();
  return { ok: r.status === 0 && !r.error, out };
}

/**
 * Windows 上 Python 的常见安装根 —— **取证与安装共用一份**。
 *
 * 这份清单的教训是「**按这台机的实际布局问，不按我们指望它装在哪问**」
 * （ 第三轮，取证第一次上线时当场订正的）：最初只列标准落点
 * （`LOCALAPPDATA\Programs\Python` 一族），而现场那台机的读数是——标准落点
 * **一族零命中**、PATH 里却带着 `D:\Users\<name>\...` 与 `D:\Program Files\...`。
 * 也就是说这台机把用户数据与程序放在 `D:` 盘，解释器（如果装了）根本不在标准落点上；
 * 只查标准落点会**反向误导**成「这台机真的没装」。
 *
 * 所以清单扩成三类：**标准落点** + **本机 PATH 上真实出现过的盘符下的同类位置**
 * + **其他账号 profile 里的按用户安装**（`<盘>:\Users\*\AppData\Local\Programs\Python`）
 * —— 最后一类正是「`yuedu` 会话答得出来、`NT AUTHORITY\SYSTEM` 构建账号答不出来」
 * 的那一格，也是这一整条路径最初的症状。
 *
 * 盘符**从 PATH 里反推**而不是写死 `C:` / `D:`：写死等于把「这台机怎么装」又假设
 * 了一遍，而 PATH 是现成的、这台机自己的事实。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
/**
 * 本机 PATH 上真实出现过的盘符（`C:\\` / `D:\\`，去重）—— **一处定义、多处用**。
 *
 * 为什么不能写死 `C:`：那等于把「这台机怎么装」又假设了一遍，而 PATH 是这台机
 * 自己的事实（现场那台就把用户数据与程序放在 `D:` 盘）。调用方目前有两处
 * （Python 安装根、winget 落点），两处问的是同一个问题。
 *
 * ⚠️ **不要按分隔符切**：`path.delimiter` 是**跑这段的宿主**的分隔符（开发机是
 * `:`），而盘符自带 `:` —— 一按 `:` 切就把 `C:\\` 切成 `C` 与 `\\`，盘符一个都
 * 认不出来（实测踩过）。这里改成**在整串 PATH 上直接找盘符**：取「行首或 `;` 之后
 * 紧跟 `X:\\` / `X:/`」的位置，与切分解耦。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {string[]} 形如 `["C:\\\\", "D:\\\\"]`
 */
export function pathDrives(env) {
  const drives = new Set();
  for (const m of String(env["PATH"] ?? "").matchAll(/(?:^|;)(?<drive>[A-Za-z]:)[\\/]/g)) {
    drives.add(`${m.groups?.["drive"]}\\`);
  }
  return [...drives];
}

/**
 * 机器上所有账号的 profile 根（`<盘>:\\Users`）—— **一处定义、多处用**。
 *
 * 另附 `C:\\Users`：PATH 里不一定有 `C:`，纯 PATH 反推会漏掉系统盘上的 profile。
 * 「其他账号的 profile」正是这条路径最初的症状所在 —— `yuedu` 会话答得出来、
 * `NT AUTHORITY\\SYSTEM` 构建账号答不出来。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function userRoots(env) {
  const roots = new Set([String.raw`C:\Users`]);
  for (const drive of pathDrives(env)) {
    roots.add(path.join(drive, "Users"));
  }
  return [...roots];
}

/**
 * Windows 上 Python 的常见安装根 —— **取证与安装共用一份**。
 *
 * 这份清单的教训是「**按这台机的实际布局问，不按我们指望它装在哪问**」
 * （ 第三轮，取证第一次上线时当场订正的）：最初只列标准落点
 * （`LOCALAPPDATA\\Programs\\Python` 一族），而现场那台机的读数是——标准落点
 * **一族零命中**、PATH 里却带着 `D:\\Users\\<name>\\...` 与 `D:\\Program Files\\...`。
 * 也就是说这台机把用户数据与程序放在 `D:` 盘，解释器（如果装了）根本不在标准落点上；
 * 只查标准落点会**反向误导**成「这台机真的没装」。
 *
 * 所以清单扩成三类：**标准落点** + **本机 PATH 上真实出现过的盘符下的同类位置**
 * + **其他账号 profile 里的按用户安装**（`<盘>:\\Users\\*\\AppData\\Local\\Programs\\Python`）
 * —— 最后一类正是「`yuedu` 会话答得出来、`NT AUTHORITY\\SYSTEM` 构建账号答不出来」
 * 的那一格，也是这一整条路径最初的症状。
 *
 * 盘符与用户根取自 {@link pathDrives} / {@link userRoots}（与 `wingetCandidates`
 * 共用同一份证据 —— PATH 反推，不写死 `C:`）。
 *
 * @param {Record<string, string | undefined>} env
 * @param {(p: string) => string[]} [listDirs] 列目录（单测注入；默认真读 `fs`）
 * @returns {string[]}
 */
export function pythonInstallRoots(env, listDirs = listDirectories) {
  const roots = [
    path.join(env["LOCALAPPDATA"] ?? "", "Programs", "Python"),
    path.join(env["ProgramFiles"] ?? "", "Python"),
    path.join(env["ProgramFiles(x86)"] ?? "", "Python"),
    path.join(env["ALLUSERSPROFILE"] ?? "", "Python"),
  ];
  // 本机 PATH 上出现过的盘符 ——「这台机把东西装在哪」的现成证据，比假设 `C:` 强。
  for (const drive of pathDrives(env)) {
    roots.push(path.join(drive, "Program Files", "Python"));
    roots.push(path.join(drive, "Python"));
    roots.push(path.join(drive, "Programs", "Python"));
  }
  // 展开 `<盘>:\\Users\\<账号>\\AppData\\Local\\Programs\\Python`。
  for (const usersRoot of userRoots(env)) {
    for (const profile of listDirs(usersRoot)) {
      roots.push(path.join(profile, "AppData", "Local", "Programs", "Python"));
    }
  }
  return [...new Set(roots)].filter((p) => p.length > 0 && path.dirname(p) !== p);
}

/**
 * 「这个执行账号到底看得见什么」——失败时的取证（ 第三轮）。
 *
 * 触发它的是一对**相反的读数**：同一台机器上，人在自己的会话里跑 `python -V` 答
 * `Python 3.12.2`，而这里报「一个都没有」。两者不矛盾，是**执行身份不同** ——
 * Runner 以服务 / 代理账号跑、用的是机器 PATH，而 python.org 安装包的默认选项
 * 「Install for me only」只写进**安装者那个用户**的 PATH。
 *
 * 这两种情形（装过但账号看不见 / 真的没装）在日志里逐字同形，处置却相反：
 * 位置命中而命令探不到 ⇒ 改这个账号的 PATH 或机器级重装，**别重复装**；
 * 位置也没命中 ⇒ 才是这台机真没装（此时三条装通道才是对的）。把这两条分岔打印出来，
 * 判读就不需要有人远程登进那台构建机。
 *
 * @param {{env?: Record<string, string | undefined>, account?: string,
 *          existing?: (p: string) => boolean,
 *          listDirs?: (p: string) => string[]}} [options]
 * @returns {string[]} 要逐行打印的取证内容
 */

export const PYTHON_EMBED_VERSION = "3.12.8";

/**
 * 通道 2：`scoop install python`（开发机常见，按用户、无管理员）。
 *
 * @param {{run: (cmd: string, args: string[]) => {ok: boolean, out: string},
 *          env: Record<string, string | undefined>,
 *          existing: (p: string) => boolean,
 *          findExeUnder: (root: string) => string | null}} ctx
 * @returns {{path: string | null, channel: string, reason: string | null}}
 */
export function viaScoop({ run: runCmd, env, existing, findExeUnder: findExe }) {
  if (!runCmd("scoop", ["--version"]).ok) {
    return { path: null, channel: "scoop", reason: "盘上没有 scoop" };
  }
  const r = runCmd("scoop", ["install", "python"]);
  if (!r.ok) {
    return {
      path: null,
      channel: "scoop",
      reason: `scoop 安装失败：${firstLine(r.out)}`,
    };
  }
  // scoop 的默认落点不在 `findExeUnderAllRoots()` 的覆盖面里，单独找一遍。
  const userProfile = env["USERPROFILE"] ?? env["HOME"] ?? "";
  for (const root of [
    path.join(userProfile, "scoop", "shims"),
    path.join(userProfile, "scoop", "apps", "python", "current"),
  ]) {
    const candidate = path.join(root, "python.exe");
    if (existing(candidate)) {
      return { path: candidate, channel: "scoop", reason: null };
    }
    const found = findExe(root);
    if (found) {
      return { path: found, channel: "scoop", reason: null };
    }
  }
  return {
    path: null,
    channel: "scoop",
    reason: "scoop 报安装成功，但找不到解释器",
  };
}

/**
 * 通道 3：按需下载官方 embed 包解到**检出本地**（前两条都够不着时的兜底）。
 *
 * 这是本节点上唯一真跑通过的一条 —— 不碰系统、不需要管理员、不依赖任何包管理器。
 * 本仓只需要解释器本身（`zipfile` / `json` 都是标准库），所以 embed 包**不带 pip**
 * 也不影响。落点固定（`python-embeded/`），装了就不再下第二遍。
 *
 * @param {{env: Record<string, string | undefined>,
 *          existing: (p: string) => boolean,
 *          mkdir: (p: string) => void,
 *          download: (url: string, dest: string) => void,
 *          unzip: (zip: string, dest: string) => void,
 *          cwd: string}} ctx
 * @returns {{path: string | null, channel: string, reason: string | null}}
 */
export function viaEmbed({ env, existing, mkdir, download, unzip, cwd }) {
  const root = path.join(cwd, "python-embeded");
  const exe = path.join(root, "python.exe");
  if (existing(exe)) {
    return { path: exe, channel: "embed", reason: null };
  }
  const zip = path.join(
    env["TEMP"] ?? env["TMP"] ?? root,
    `python-${PYTHON_EMBED_VERSION}-embed-amd64.zip`,
  );
  const url = `https://www.python.org/ftp/python/${PYTHON_EMBED_VERSION}/python-${PYTHON_EMBED_VERSION}-embed-amd64.zip`;
  try {
    mkdir(root);
    download(url, zip);
    unzip(zip, root);
  } catch (error) {
    return {
      path: null,
      channel: "embed",
      reason: `embed 包下载/解压失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return existing(exe)
    ? { path: exe, channel: "embed", reason: null }
    : { path: null, channel: "embed", reason: `embed 包解出来没有 ${exe}` };
}

/**
 * 真下一份文件（落盘）。
 *
 * **用 `curl.exe` 而不是 `node:https`**：本模块的所有外部动作都走同一个同步 `run()`
 * （见文件头「它为什么自己起子进程」），而下载要么把这套改成异步、要么自己驱动流 ——
 * 两者都会让这一步多一层与「工具链自证」本身无关的失败面。`curl.exe` 是 Windows 10
 * 1803 起的系统自带件，与 `tar` 同一档可得性。
 *
 * `-L` 跟随重定向（python.org 的下载链接会 302 到 CDN），`--fail` 把 4xx/5xx 变成
 * 非零退出（否则错误页会被当成 zip 存下来，失败推迟到解压那一步、报错指不到真因）。
 *
 * @param {string} url
 * @param {string} dest
 */
export function downloadFile(url, dest, { run: runCmd = run } = {}) {
  const r = runCmd("curl", ["-L", "--fail", "--silent", "--show-error", "-o", dest, url]);
  if (!r.ok) {
    throw new Error(r.out || `curl 下载失败（${url}）`);
  }
}

/**
 * 解一个 zip 到目标目录（`tar` 在 Windows 10+ 自带，且认 zip）。
 *
 * @param {string} zip
 * @param {string} dest
 */
export function unzipArchive(zip, dest) {
  const r = run("tar", ["-xf", zip, "-C", dest]);
  if (!r.ok) {
    throw new Error(r.out || "tar -xf 解压失败");
  }
}

/**
 * POSIX 上的安装分支：macOS 只认 `brew`，Linux 在 `apt-get` / `dnf` / `apk` 里挑
 * **第一个真存在**的；一个都没有就返回「请自行安装」而不是去猜。
 *
 * 刻意**不调 `sudo`**：本入口有两个消费方 —— 自托管节点（无人值守）与本地开发机
 * （人的会话）。前者遇到权限提示就是挂死，后者不该被测试入口替它做系统级决定；
 * 权限那一层归平台侧的人（规范 §13.5.3.5）。
 *
 * @param {{run: (cmd: string, args: string[]) => {ok: boolean, out: string}, platform: NodeJS.Platform}} input
 * @returns {{installed: boolean, path: string | null, reason: string | null}}
 */
export function installPythonPosix(
  /** @type {{ run: (cmd: string, args: string[]) => {ok:boolean,out:string}, platform: string, findPython: (opts?: any) => any }} */ {
    run: runCmd,
    platform,
    findPython,
  },
) {
  /** 元组是 `[命令, 判断它在不在时带的参数, 真要装时带的参数]` ——
   *  `apt-get --version` 与 `apt-get install -y python3` 是两件事，别糊成一个数组。 */
  /** @type {Array<[string, string[], string[]]>} */
  const plans =
    platform === "darwin"
      ? [["brew", ["--version"], ["install", "python@3.12"]]]
      : [
          ["apt-get", ["--version"], ["install", "-y", "python3"]],
          ["dnf", ["--version"], ["install", "-y", "python3"]],
          ["apk", ["--version"], ["add", "python3"]],
        ];
  for (const [cmd, probeArgs, args] of plans) {
    /* 用 `--version` 判它在不在，而不是 `shutil.which`：本脚本刻意只用
     * `node:child_process`（见文件头），少一层平台差异。 */
    if (!runCmd(cmd, probeArgs).ok) {
      continue;
    }
    const r = runCmd(cmd, args);
    if (!r.ok) {
      return {
        installed: false,
        path: null,
        reason: `${cmd} 安装失败（多半是没有权限 —— 本步刻意不替你 sudo）：${r.out}`,
      };
    }
    /* 装完**复验**：本进程的环境早于安装，PATH 不一定会自己刷新（Windows 上
     * 机器级安装要新会话才生效；POSIX 上包管理器装的多半已在 PATH 上）。 */
    const after = findPython({ run: runCmd });
    return after
      ? { installed: true, path: after.path, reason: null }
      : {
          installed: true,
          path: null,
          reason: `${cmd} 退 0，但装完仍解析不到解释器（PATH 要新会话才刷新时属正常，重跑一次即可）`,
        };
  }
  return {
    installed: false,
    path: null,
    reason:
      platform === "darwin"
        ? "找不到 brew —— 请用 python.org 的安装包装 Python 3"
        : "apt-get / dnf / apk 都不在 —— 请用发行版的包管理器或 python.org 装 Python 3",
  };
}

/**
 * 在所有常见安装根下找一个解释器（找第一个命中）。
 *
 * @param {Record<string, string | undefined>} env
 * @returns {string | null}
 */

export function findExeUnderAllRoots(env) {
  for (const root of pythonInstallRoots(env)) {
    const found = findExeUnder(root);
    if (found) {
      return found;
    }
  }
  return null;
}

/**
 * `winget` 的候选绝对路径 —— **按「本账号 → 其他账号 → 机器级」排列**。
 *
 * 只探**当前账号**的 `%LOCALAPPDATA%` 是不够的，这一条**已被节点自己的日志证伪**
 * ：那台机器的构建步骤跑在 `NT AUTHORITY\\SYSTEM` 下，而
 * `winget` 是**按用户**安装的 MSIX 别名 —— 它的落点在**装它的那个用户**的 profile
 * 下。`SYSTEM` 的 `%LOCALAPPDATA%` 是
 * `C:\\Windows\\system32\\config\\systemprofile\\AppData\\Local`，
 * 那里**结构上不可能**有它。于是「只探本账号」在日志上表现为「这台机没有 winget」，
 * 真因却是「找错了账号的 profile」—— 与 `pythonInstallRoots` 那一格是**同一个错认**
 * （见 {@link pythonForensics}），只是那次它红在**取证打印**上、这次红在
 * **查找本身**上。
 *
 * 修法沿用上面那套证据（{@link pathDrives} / {@link userRoots}），**不另写第二份
 * 落点清单** —— 两处问的是同一个问题，答案也该是同一份来源（现场那台把用户数据放在
 * `D:` 盘，用 PATH 反推正好拿到它，写死 `C:` 就会漏）。
 *
 * 三种「基」的拼法**不同**，所以分开拼而不是拿一个 base 套通用后缀：本账号的
 * `%LOCALAPPDATA%` 已经是 `…\\AppData\\Local`；其他账号还要补 `AppData\\Local`；
 * 机器级直接就在 `WindowsApps\\` 下。套通用后缀会把用户 profile 那几条拼成不存在的
 * 路径。找到谁的 `winget` 都能用：`--scope user` 装进的是**当前执行账号**的 profile，
 * 与那个 `winget.exe` 属于谁无关。
 *
 * @param {Record<string, string | undefined>} env
 * @param {(p: string) => string[]} [listDirs] 列目录（单测注入；默认真读 `fs`）
 * @returns {string[]} 候选路径（可能为空；调用方逐个判在不在盘上）
 */
export function wingetCandidates(env, listDirs = listDirectories) {
  /* 列目录一步**按「少几个候选」处理**：别人的 profile 常常读不动（权限），
   * 那不是这一步的失败 —— 本函数是导出的、注入的 `listDirs` 也可能自己抛，
   * 都当空。 */
  const profiles = userRoots(env).flatMap((root) => {
    try {
      return listDirs(root);
    } catch {
      return [];
    }
  });
  const bases = [
    // 本账号的 `%LOCALAPPDATA%` 本身就已经是 `…\\AppData\\Local`。
    env["LOCALAPPDATA"],
    // 其他账号：`<盘>:\\Users\\<名>` 还要补 `AppData\\Local`。
    ...profiles.map((profile) => path.join(profile, "AppData", "Local")),
    // 机器级：`Program Files\\WindowsApps\\`。
    ...pathDrives(env).map((drive) => path.join(drive, "Program Files")),
    env["ProgramFiles"],
  ];
  const out = [];
  for (const base of bases) {
    if (!base) {
      continue;
    }
    out.push(path.join(base, "Microsoft", "WindowsApps", "winget.exe"));
    out.push(path.join(base, "WindowsApps", "winget.exe"));
  }
  return [...new Set(out)];
}

/**
 * `winget` 在**本账号**用户级标准落点上的绝对路径（不在盘上时返回 `null`）。
 *
 * 保留这一条是因为「本账号的落点」仍然是最常见的那一档（人机同账号时它就是答案）；
 * 找不到时的完整回退链见 {@link wingetCandidates}。
 *
 * @param {Record<string, string | undefined>} env
 * @param {(p: string) => boolean} [existing] 盘上有没有它（单测注入；默认真 `fs`）
 * @returns {string | null}
 */
export function wingetAtStandardLocation(env, existing = fs.existsSync) {
  const base = env["LOCALAPPDATA"];
  // 没有 `LOCALAPPDATA` 时**不**拼出一个相对路径来冒充绝对路径。
  if (!base) {
    return null;
  }
  const p = path.join(base, "Microsoft", "WindowsApps", "winget.exe");
  return existing(p) ? p : null;
}

/**
 * 在 `root` 下递归找 `python.exe`（找第一个）。
 *
 * @param {string} root
 * @returns {string | null}
 */
export function findExeUnder(root) {
  if (!root || !fs.existsSync(root)) {
    return null;
  }
  for (const name of ["python.exe", "python3.exe"]) {
    const hit = walk(root, name);
    if (hit) {
      return hit;
    }
  }
  return null;
}

/**
 * 挑一个**真能跑**的 Python（返回候选名与路径）。
 *
 * 「命令在」不等于「是可用解释器」：Microsoft Store 的占位别名 `python.exe` 在盘上、
 * `--version` 退非零 —— 那正是本步骤存在的理由（自证要回答的是「门禁要的那个解释器
 * 在不在」，不是「盘上有没有一个叫 python 的文件」）。所以要真起一次进程判退出码。
 *
 * `path` 目前恒为 `null`（探名字不探盘上路径），但它在**形状上**是 `string | null`：
 * 调用方按「有 path 就打 path、没有就打 command」写（`ci-env-probe.mjs` 那几处
 * `python.path ?? python.command`）。把这个字段收成 `null` 字面量类型，
 * 那几处兜底就会被读成恒真 —— 所以这里补一条显式返回类型。
 *
 * @returns {{command: string, path: string | null, version: string} | null}
 */
