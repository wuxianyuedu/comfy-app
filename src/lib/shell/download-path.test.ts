// 「浏览器下载落到哪个目录」的判据单测（#6221）。
//
// 三档平台分支跑不到另外两种，所以平台 / env / home / XDG 文件内容都可注入 ——
// 判据（选哪一档）与「那台机器上到底有没有这个目录」是两件事，后者归路由。

import { describe, expect, it } from "vitest";

import { parseXdgDownloadDir, resolveDownloadDir } from "./download-path";

describe("resolveDownloadDir：三平台各落一档", () => {
  it("Windows / macOS 用 <用户目录>/Downloads（不读 shell 注册表值）", () => {
    expect(resolveDownloadDir({ platform: "win32", home: "C:/Users/me", env: {} })).toEqual({
      path: "C:/Users/me/Downloads",
    });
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
