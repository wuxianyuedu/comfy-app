// 「浏览器下载落到哪个目录」的判据单测（#6221）。
//
// 三档平台分支跑不到另外两种，所以平台 / env / home / 配置内容都可注入 ——
// 判据（选哪一档）与「那台机器上到底有没有这个目录」是两件事，后者归路由。
//
// Windows 那一档的判据本轮回炉：从「自己拼 <用户目录>/Downloads」改成「读系统
// `User Shell Folders` 里那一条」，因为用户把下载目录移到别的盘之后，浏览器跟的是
// 系统那份配置而拼出来的路径。`resolveDownloadDir` 只处理「配置说了什么」，
// 所以两条用例各自钉一半：解析（纯函数）+ 定档（注入值）。

import { describe, expect, it } from "vitest";

import {
  expandWindowsEnv,
  parseWindowsDownloadsValue,
  parseXdgDownloadDir,
  resolveDownloadDir,
} from "./download-path";

/** `reg query` 的真实输出形态（表格 + 空行 + 结尾空行）。
 *  值刻意写成 `%USERPROFILE%` 那种展开型 —— 系统自己写进去的默认形态就是它。 */
const REG_OUTPUT = String.raw`
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders
    {374DE290-123F-4565-9164-39C4925E467B}    REG_EXPAND_SZ    %USERPROFILE%\Downloads

`;

describe("resolveDownloadDir：三平台各落一档", () => {
  it("Windows 读系统配置出来的目录（用户改过就跟着改）", () => {
    expect(
      resolveDownloadDir({
        platform: "win32",
        home: "C:/Users/me",
        env: {},
        windowsDownloads: String.raw`E:\我的下载`,
      }),
    ).toEqual({ path: String.raw`E:\我的下载` });
  });

  it(String.raw`Windows 默认形状（%USERPROFILE%\Downloads）展开成用户目录`, () => {
    expect(
      resolveDownloadDir({
        platform: "win32",
        home: "C:/Users/me",
        env: { USERPROFILE: String.raw`C:\Users\me` },
        windowsDownloads: REG_OUTPUT,
      }),
    ).toEqual({ path: String.raw`C:\Users\me\Downloads` });
  });

  it("Windows 读不到配置 → 退 <用户目录>/Downloads", () => {
    expect(
      resolveDownloadDir({
        platform: "win32",
        home: "C:/Users/me",
        env: {},
        windowsDownloads: null,
      }),
    ).toEqual({ path: String.raw`C:\Users\me\Downloads` });
    expect(resolveDownloadDir({ platform: "win32", home: "C:/Users/me", env: {} })).toEqual({
      path: String.raw`C:\Users\me\Downloads`,
    });
  });

  it("Windows 配置解析不出绝对路径 → 也退默认，不猜一个用户没配过的位置", () => {
    expect(
      resolveDownloadDir({
        platform: "win32",
        home: "C:/Users/me",
        env: {},
        windowsDownloads: String.raw`%UNKNOWN_VAR%\Downloads`,
      }),
    ).toEqual({ path: String.raw`C:\Users\me\Downloads` });
  });

  it("macOS 用 ~/Downloads（系统默认，浏览器同样落这里）", () => {
    expect(resolveDownloadDir({ platform: "darwin", home: "/Users/me", env: {} })).toEqual({
      path: "/Users/me/Downloads",
    });
  });

  it("Linux 读 XDG_DOWNLOAD_DIR（桌面环境改过就用改过的）", () => {
    const xdgUserDirs = 'XDG_DESKTOP_DIR="$HOME/桌面"\nXDG_DOWNLOAD_DIR="$HOME/下载"\n';
    expect(
      resolveDownloadDir({
        platform: "linux",
        home: "/home/me",
        env: { HOME: "/home/me" },
        xdgUserDirs,
      }),
    ).toEqual({ path: "/home/me/下载" });
  });

  it("Linux 没有该配置 / 配置里没写下载目录 → 回默认 Downloads", () => {
    expect(
      resolveDownloadDir({ platform: "linux", home: "/home/me", env: {}, xdgUserDirs: null }),
    ).toEqual({ path: "/home/me/Downloads" });
    expect(
      resolveDownloadDir({
        platform: "linux",
        home: "/home/me",
        env: {},
        xdgUserDirs: 'XDG_DESKTOP_DIR="$HOME/桌面"\n',
      }),
    ).toEqual({ path: "/home/me/Downloads" });
  });

  it("拿不到用户目录 → null（不编一个地址报给用户）", () => {
    expect(resolveDownloadDir({ platform: "linux", home: "", env: {} })).toEqual({ path: null });
  });
});

describe("parseWindowsDownloadsValue", () => {
  it("从 reg query 的表格里取值那一列（含空格的路径不被切坏）", () => {
    expect(parseWindowsDownloadsValue(REG_OUTPUT, { USERPROFILE: String.raw`C:\Users\me` })).toBe(
      String.raw`C:\Users\me\Downloads`,
    );
    expect(
      parseWindowsDownloadsValue(
        String.raw`
    {374DE290-123F-4565-9164-39C4925E467B}    REG_SZ    D:\Program Files\下载
`,
        {},
      ),
    ).toBe(String.raw`D:\Program Files\下载`);
  });

  it("裸值也认（上游读法不是 reg 时不必迁就它的输出格式）", () => {
    expect(parseWindowsDownloadsValue(String.raw`D:\dl`, {})).toBe(String.raw`D:\dl`);
  });

  it("%变量%展开（REG_EXPAND_SZ 的语义），大小写不敏感", () => {
    expect(expandWindowsEnv(String.raw`%USERPROFILE%\Downloads`, { USERPROFILE: "C:/u" })).toBe(
      String.raw`C:/u\Downloads`,
    );
    /* Windows 自己的键名大小写形态不定（`SystemDrive` / `SYSTEMDRIVE` 都见过），
     * 所以大小写不敏感那一半由变量名自己去试。 */
    expect(expandWindowsEnv(String.raw`%SystemDrive%\dl`, { SYSTEMDRIVE: "D:" })).toBe(
      String.raw`D:\dl`,
    );
  });

  it("相对路径 / 没认出的 %变量% / 空值 → null（交给默认档）", () => {
    expect(parseWindowsDownloadsValue(String.raw`Downloads`, {})).toBeNull();
    expect(parseWindowsDownloadsValue(String.raw`%NOPE%\Downloads`, {})).toBeNull();
    expect(parseWindowsDownloadsValue("   ", {})).toBeNull();
  });
});

describe("parseXdgDownloadDir", () => {
  it("取绝对路径原样", () => {
    expect(parseXdgDownloadDir('XDG_DOWNLOAD_DIR="/mnt/d/下载"', {})).toBe("/mnt/d/下载");
  });

  it("`$HOME` 前缀展开成用户目录", () => {
    expect(parseXdgDownloadDir('XDG_DOWNLOAD_DIR="$HOME/dl"', { HOME: "/home/me" })).toBe(
      "/home/me/dl",
    );
  });

  it("`$HOME` 单独一项也展开（不少发行版的默认写法）", () => {
    expect(parseXdgDownloadDir('XDG_DOWNLOAD_DIR="$HOME"', { HOME: "/home/me" })).toBe("/home/me");
  });

  it("空串 / 缺 HOME → null（交给默认档）", () => {
    expect(parseXdgDownloadDir('XDG_DOWNLOAD_DIR=""', { HOME: "/home/me" })).toBeNull();
    expect(parseXdgDownloadDir('XDG_DOWNLOAD_DIR="$HOME/dl"', {})).toBeNull();
    expect(parseXdgDownloadDir("", { HOME: "/home/me" })).toBeNull();
  });
});
