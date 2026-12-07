// ── 「浏览器下载落到哪一个目录」的唯一判据（#6221）────────────────────────
//
// 背景：桌面壳里的下载是应用内部触发的浏览器下载 —— 用户不在浏览器里、
// **看不到任何下载条**，弹一句「已下载 xxx.json」之后文件去哪了全靠猜。
//
// 这里只回答「目录在哪」这一件事。三档按平台判：
//   · Windows：`<用户目录>\Downloads` —— 刻意**不读** shell:Downloads 的注册表值：
//     它被改到别处时，浏览器跳过的是一层「已知文件夹」解析，而 `explorer` 打开的
//     是这条路径；读注册表等于把「这个值能不能解析」这一层风险搬进来，收益是
//     0.01% 的用户少看一句「文件在你的下载目录」，不划算。
//   · macOS：`~/Downloads`（系统默认，浏览器同样默认落这里）。
//   · Linux：`XDG_DOWNLOAD_DIR`（`~/.config/user-dirs.dirs` 里那条，桌面环境改过
//     就用改过的），没有则 `~/Downloads`。
//
// 与「本机下载目录是不是该被创建」无关：这里**不建目录**，没有就如实回一句。
//
// 声明形态按 §18.4 取第一类（`server-only`）：消费方只有 tRPC 的 `setting.downloadDir` /
// `revealDownloadDir` 两条路由，本模块一次也不进浏览器图；同目录的 `reveal-path.ts` 与
// `open-in-browser.ts` 之所以登记成第三类，是因为它们要能被纯 Node 宿主加载（兄弟件
// `log-path-tokens` / MCP 通道），本模块没有这条约束 —— 它读的是 `os.homedir()`，脱离
// 应用宿主就没有意义。

import "server-only";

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
  const raw = match?.groups?.dir?.trim() ?? "";
  if (raw === "") {
    return null;
  }
  /* XDG 的值里允许 `$HOME` 前缀（各发行版的默认写法就是它）。 */
  if (raw === "$HOME" || raw.startsWith("$HOME/")) {
    const home = env.HOME ?? "";
    if (home === "") {
      return null;
    }
    return `${home}${raw.slice("$HOME".length)}`;
  }
  return raw;
}

/**
 * 本机浏览器的下载落点。
 *
 * `platform` / `env` / `home` 可注入：判据在三种平台下各有分支，注入比在用例里
 * 去改 `process` 可靠（本机单测跑不到另外两种平台）。
 */
export function resolveDownloadDir(
  options: {
    env?: Record<string, string | undefined>;
    home?: string;
    platform?: string;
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
  return { path: path.join(home, "Downloads") };
}
