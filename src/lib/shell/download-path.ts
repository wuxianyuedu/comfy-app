// ── 「浏览器下载落到哪一个目录」的唯一判据（#6221）────────────────────────
//
// 背景：桌面壳里的下载是应用内部触发的浏览器下载 —— 用户不在浏览器里、
// **看不到任何下载条**，弹一句「已下载 xxx.json」之后文件去哪了全靠猜。
//
// 这里只回答「目录在哪」这一件事。要回答的不是「平台默认在哪」，而是**系统里那份
// 配置说在哪**：用户把下载目录改到别的盘之后，浏览器跟着那份配置走（Chromium 与
// WebView2 都调 shell 的「已知文件夹」解析），而 `<用户目录>\Downloads` 只是
// **没配置时**的默认值。所以三档都读配置、读不到才退默认：
//
//   · Windows：`User Shell Folders` 里 `{374DE290-123F-4565-9164-39C4925E467B}`
//     （= `FOLDERID_Downloads`）—— 系统「属性 → 位置 → 移动」改的正是这一条。
//   · macOS：`~/Downloads`（系统默认，浏览器同样默认落这里）。
//   · Linux：`XDG_DOWNLOAD_DIR`（`~/.config/user-dirs.dirs` 里那条，桌面环境改过
//     就用改过的），没有则 `~/Downloads`。
//
// ## 为什么 Windows 那条判据要真去问系统（#6221 的现场）
//
// 这里曾经写着「刻意不读注册表值」，理由是「读注册表等于把能不能解析这一层风险搬进来」。
// 那个取舍在**用户改过下载目录**的机器上是错的：界面报 `C:\Users\<名>\Downloads`，
// 文件实际落在自定义的 Downloads —— 「打开下载目录」打开一个空目录，用户的文件在
// 旁边那个目录里。而读一次值的代价是一趟毫秒级的 `reg query`（不碰磁盘、不起常驻进程），
// 比「自己拼路径再猜对」便宜得多。
//
// 读不到（`reg` 不存在 / 值缺失 / 值是相对路径）一律回 null，由调用方退默认 ——
// 「读失败」与「没配置」对用户是同一件事，不必分开。
//
// ## 与「目录该不该被创建」无关
//
// 这里**不建目录**，没有就如实回一句（`setting.downloadDir` 的 `exists`）。
//
// ## 声明形态
//
// 按 §18.4 取第一类（`server-only`）：消费方只有 tRPC 的 `setting.downloadDir` /
// `revealDownloadDir` 两条路由，本模块一次也不进浏览器图。同目录的 `reveal-path.ts`
// 与 `open-in-browser.ts` 之所以登记成第三类，是因为它们要能被纯 Node 宿主加载
// （兄弟件 `log-path-tokens` / MCP 通道），本模块没有这条约束。

import "server-only";

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export type DownloadLocation = {
  /** 绝对路径；判不出（拿不到用户目录）时为 null。 */
  path: string | null;
};

/** 从 XDG 配置文件的内容里取下载目录（纯函数，便于单测）。 */
export function parseXdgDownloadDir(
  content: string,
  env: Record<string, string | undefined>,
): string | null {
  const match = /^\s*XDG_DOWNLOAD_DIR\s*=\s*"(?<dir>[^"]*)"/m.exec(content);
  const raw = match?.groups?.["dir"]?.trim() ?? "";
  if (raw === "") {
    return null;
  }
  /* XDG 的值里允许 `$HOME` 前缀（各发行版的默认写法就是它）。 */
  if (raw === "$HOME" || raw.startsWith("$HOME/")) {
    const home = env["HOME"] ?? "";
    if (home === "") {
      return null;
    }
    return `${home}${raw.slice("$HOME".length)}`;
  }
  return raw;
}

/** 展开 `%NAME%` 形态的环境变量（`REG_EXPAND_SZ` 的语义）；认不出的原样留着，
 *  由随后的「是不是绝对路径」把它挡掉。 */
export function expandWindowsEnv(value: string, env: Record<string, string | undefined>): string {
  return value.replaceAll(/%[^%]+%/g, (whole) => {
    const name = whole.slice(1, -1);
    return env[name] ?? env[name.toUpperCase()] ?? env[name.toLowerCase()] ?? whole;
  });
}

/**
 * `User Shell Folders` 里 downloads 那条 → 绝对路径（纯函数，便于单测）。
 *
 * 入参可以是 `reg query` 的一行输出（`    {374DE290-…}    REG_EXPAND_SZ    %USERPROFILE%\Downloads`），
 * 也可以只是值本身。系统写进去的默认形态就是带 `%USERPROFILE%` 的展开型字符串，
 * 所以这里必须展开变量；展开后仍不是绝对路径的（保留下了没认出的 `%X%`）判 null，
 * 不去猜一个用户没配过的位置。
 */
export function parseWindowsDownloadsValue(
  raw: string,
  env: Record<string, string | undefined>,
): string | null {
  const value = extractRegValue(raw) ?? raw;
  const expanded = expandWindowsEnv(value.trim(), env).trim();
  if (expanded === "") {
    return null;
  }
  if (expanded.includes("%")) {
    return null;
  }
  return path.win32.isAbsolute(expanded) ? expanded : null;
}

/** 输出里取「值」那一列：表格是 `名字 <多空白> REG_xxx_SZ <多空白> 值`。
 *  按 `REG_\w+` 切一刀而不是按空白切分 —— 路径本身可以含空格。 */
function extractRegValue(raw: string): string | null {
  const match = /^\s*\S+\s+REG_(?:EXPAND_)?SZ\s+(?<value>.*)$/m.exec(raw);
  return match?.groups?.["value"] ?? null;
}

/** 问系统「下载目录在哪」。`reg query` 那一路失败（键不存在 / `reg` 不可用）回 null。 */
async function readWindowsDownloadsValue(
  env: Record<string, string | undefined>,
): Promise<string | null> {
  const key = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders`;
  /* `{374D…}` 是 FOLDERID_Downloads 的 KNOWN_FOLDER 形态 —— 「属性 → 位置 → 移动」
   * 改的就是这一条，默认值写在同键的 `Downloads` 这一项里，但被改过的用户只更新
   * 前者，所以读前者。 */
  const valueName = "{374DE290-123F-4565-9164-39C4925E467B}";
  return new Promise((resolve) => {
    execFile(
      /*turbopackIgnore: true*/ "reg.exe",
      ["query", key, "/v", valueName],
      { encoding: "utf8", timeout: 3000, windowsHide: true },
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        resolve(parseWindowsDownloadsValue(String(stdout), env));
      },
    );
  });
}

/** 读 Linux 桌面环境的下载目录配置（`~/.config/user-dirs.dirs`）；其它平台不读。
 *
 * 读不到就回 null —— 「没有这条配置」与「配置里没写下载目录」在
 * `resolveDownloadDir` 里同归「默认 `~/Downloads`」，不必在这里区分。 */
function readXdgUserDirs(home: string): string | null {
  if (process.platform !== "linux") {
    return null;
  }
  try {
    return readFileSync(path.join(home, ".config", "user-dirs.dirs"), "utf8");
  } catch {
    return null;
  }
}

/**
 * 本机浏览器的下载落点（只吃注入值，自己不去问系统 —— 问系统的部分在
 * `resolveDownloadDirAsync`）。
 *
 * `platform` / `env` / `home` / 配置内容都可注入：判据在三种平台下各有分支，注入比在
 * 用例里改 `process` 可靠（本机单测跑不到另外两种平台），也让「配置说了什么」与
 * 「那台机器的磁盘上到底有没有这个目录」彻底分开（后者归路由的 `exists`）。
 */
export function resolveDownloadDir(
  options: {
    env?: Record<string, string | undefined>;
    home?: string;
    platform?: string;
    /** Windows：`User Shell Folders` 里 downloads 那条的原值（`reg query` 的输出或裸值）；
     *  读不到传 null。缺省（undefined）按「没有配置」处理，回落默认 `~/Downloads`。 */
    windowsDownloads?: string | null;
    /** `~/.config/user-dirs.dirs` 的内容；调用方读不到就传 null。 */
    xdgUserDirs?: string | null;
  } = {},
): DownloadLocation {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  if (home === "") {
    return { path: null };
  }
  if (platform === "linux") {
    const configured = parseXdgDownloadDir(options.xdgUserDirs ?? "", env);
    if (configured !== null) {
      return { path: configured };
    }
  }
  if (
    platform === "win32" &&
    options.windowsDownloads !== null &&
    options.windowsDownloads !== undefined
  ) {
    const configured = parseWindowsDownloadsValue(options.windowsDownloads, env);
    if (configured !== null) {
      return { path: configured };
    }
  }
  /* 默认目录按**注入的 platform** 的路径规则拼，而不是宿主平台的 `path.join`：
   * 单测在 Windows 宿主上跑 darwin / linux 档时，宿主实现会把 POSIX 的 home 拼成
   * 反斜杠路径（`\Users\me\Downloads`）。`path.win32` / `path.posix` 各自不依赖宿主。
   * 两个 join 都不能裸传（会被 `unbound-method` 判成「方法与对象分离」），包一层。 */
  const defaultJoin = (base: string, leaf: string): string =>
    platform === "win32" ? path.win32.join(base, leaf) : path.posix.join(base, leaf);
  return { path: defaultJoin(home, "Downloads") };
}

/**
 * 真机上的下载落点：读一次**系统里那份配置**再定档。
 *
 * 每次调用现读、不缓存：用户随时可能在系统设置里改，而这个结论就是界面上一句提示
 * 与一枚按钮的目标，缓存只会让「改了没生效」变成新的困惑。
 */
export async function resolveDownloadDirAsync(
  options: { env?: Record<string, string | undefined>; home?: string; platform?: string } = {},
): Promise<DownloadLocation> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  if (home === "") {
    return { path: null };
  }
  if (platform === "win32") {
    return resolveDownloadDir({
      env,
      home,
      platform,
      windowsDownloads: await readWindowsDownloadsValue(env),
    });
  }
  if (platform === "linux") {
    return resolveDownloadDir({ env, home, platform, xdgUserDirs: readXdgUserDirs(home) });
  }
  return resolveDownloadDir({ env, home, platform });
}
