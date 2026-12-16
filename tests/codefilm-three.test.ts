/** P3-B②：Three.js 渲染页壳与执行器测试（不真起浏览器，注入假 page）。 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/* render-three 顶层经 compose-film 带出 db → env 校验；本测试注入全部 IO，用测试库桩。 */
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});

import { buildThreePage, sampleFrames } from "~/lib/codefilm/three-page";
import { renderThree, resolveBrowserExecutable } from "~/server/codefilm/render-three";
import type { RenderPlan } from "~/lib/codefilm/render-plan";

/* 造出来的假落点根逐条登记，跑完删掉，别把临时目录留在机器上。 */
const tmpDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

const PLAN: RenderPlan = {
  entities: [
    { id: "hero", kind: "box", position: { x: 0, y: 0, z: 0 }, size: { height: 2, width: 1 } },
  ],
  fps: 24,
  frames: [{ actorId: "hero", frame: 0, fxRef: null, pose: "蓄力", shotId: "s1" }],
  shots: [{ endFrame: 24, id: "s1", startFrame: 0 }],
  title: "测试片",
  totalFrames: 12,
};

const PNG_DATA_URL = `data:image/png;base64,${Buffer.from("fake-png").toString("base64")}`;

describe("codefilm / three-page", () => {
  it("页壳注入 RenderPlan JSON 且 CSP 禁外链", () => {
    const html = buildThreePage(PLAN, "/* bundled */");
    expect(html).toContain("window.__CODEFILM_PLAN__ =");
    expect(html).toContain("hero");
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("/* bundled */");
  });

  it("注入数据里的 < 被转义，防止破坏 script 标签", () => {
    const evil = { ...PLAN, title: "</script><script>alert(1)</script>" };
    const html = buildThreePage(evil, "/* bundled */");
    expect(html).not.toContain("</script><script>alert");
    expect(html).toContain(String.raw`\u003c/script`);
  });

  it("帧采样按步长抽帧", () => {
    expect(sampleFrames(PLAN, 4)).toEqual([0, 4, 8]);
  });
});

describe("codefilm / render-three", () => {
  it("浏览器可执行解析：找不到时返回 null 而非抛", () => {
    expect(() => resolveBrowserExecutable()).not.toThrow();
  });

  /**
   * ISSUE #6749 的复现：GA 每日档（Linux）上装的是 headless shell，落在
   * `~/.cache/ms-playwright/chromium_headless_shell-<rev>/chrome-headless-shell-linux64/`，
   * 而旧实现只认 `~/AppData/Local/ms-playwright/…-win64/chrome-headless-shell.exe` ⇒ 解析成
   * null ⇒ 快速预览只出「未找到 Chromium」的提示、不出 video，全量 E2E 红。
   * 这里在 Windows 上造一棵 Linux 形状的树真判它——注入面就是这个用途。
   */
  it("Linux 落点：~/.cache/ms-playwright 下的 headless shell 能被找到（#6749）", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cf-browser-linux-"));
    tmpDirs.push(home);
    const dir = path.join(
      home,
      ".cache",
      "ms-playwright",
      "chromium_headless_shell-1248",
      "chrome-headless-shell-linux64",
    );
    fs.mkdirSync(dir, { recursive: true });
    const exe = path.join(dir, "chrome-headless-shell");
    fs.writeFileSync(exe, "");
    expect(resolveBrowserExecutable({ env: {}, home, platform: "linux" })).toBe(exe);
  });

  it("Windows 落点仍能命中（本地不回退成红）", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cf-browser-win-"));
    tmpDirs.push(home);
    const dir = path.join(
      home,
      "AppData",
      "Local",
      "ms-playwright",
      "chromium_headless_shell-1243",
      "chrome-headless-shell-win64",
    );
    fs.mkdirSync(dir, { recursive: true });
    const exe = path.join(dir, "chrome-headless-shell.exe");
    fs.writeFileSync(exe, "");
    expect(resolveBrowserExecutable({ env: {}, home, platform: "win32" })).toBe(exe);
  });

  it("PLAYWRIGHT_BROWSERS_PATH 压过平台默认根", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cf-browser-env-"));
    tmpDirs.push(home);
    const root = path.join(home, "custom-root");
    const dir = path.join(root, "chromium_headless_shell-9", "chrome-headless-shell-linux64");
    fs.mkdirSync(dir, { recursive: true });
    const exe = path.join(dir, "chrome-headless-shell");
    fs.writeFileSync(exe, "");
    expect(
      resolveBrowserExecutable({
        env: { PLAYWRIGHT_BROWSERS_PATH: root },
        home,
        platform: "linux",
      }),
    ).toBe(exe);
  });

  it("两档都没有时返回 null（缺件不是异常，调用点转 PRECONDITION_FAILED）", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cf-browser-none-"));
    tmpDirs.push(home);
    expect(resolveBrowserExecutable({ env: {}, home, platform: "linux" })).toBeNull();
  });

  it("落点里只有别的东西（没有 headless shell 目录）也给 null，不猜", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cf-browser-other-"));
    tmpDirs.push(home);
    const root = path.join(home, ".cache", "ms-playwright");
    fs.mkdirSync(path.join(root, "chromium_headless_shell-1248", "chrome-headless-shell-linux64"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(root, "ffmpeg-1011"), { recursive: true });
    expect(resolveBrowserExecutable({ env: {}, home, platform: "linux" })).toBeNull();
  });

  it("ffmpeg 缺席时 PRECONDITION_FAILED 且不开浏览器", async () => {
    const openPage = vi.fn();
    const err = await renderThree(
      { plan: PLAN, renderId: "shot-1" },
      { ffmpegAvailable: () => Promise.resolve(false), openPage },
    ).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(openPage).not.toHaveBeenCalled();
  });

  it("逐帧渲染 + dataURL 写盘 + ffmpeg 合成，返回帧数", async () => {
    const drawn: Array<number> = [];
    const runFfmpeg = vi.fn(() => Promise.resolve({ code: 0, stderr: "" }));
    const result = await renderThree(
      { frameStep: 4, plan: PLAN, renderId: "shot-1" },
      {
        openPage: () =>
          Promise.resolve({
            close: () => Promise.resolve(),
            page: {
              evaluate: (fn: string) => {
                const matched = /__renderFrame\((?<frame>\d+)\)/.exec(fn);
                drawn.push(Number(matched?.groups?.frame ?? -1));
                return Promise.resolve(PNG_DATA_URL);
              },
              setContent: () => Promise.resolve(),
            },
          }),
        runFfmpeg,
      },
    );
    expect(drawn).toEqual([0, 4, 8]);
    expect(result.renderedFrames).toBe(3);
    expect(result.clipUrl).toContain("shot-1.mp4");
    expect(runFfmpeg).toHaveBeenCalledTimes(1);
  });

  it("dataURL 非法时明确拒绝，不写盘", async () => {
    const err = await renderThree(
      { plan: PLAN, renderId: "shot-1" },
      {
        openPage: () =>
          Promise.resolve({
            close: () => Promise.resolve(),
            page: {
              evaluate: () => Promise.resolve("not-a-data-url"),
              setContent: () => Promise.resolve(),
            },
          }),
        runFfmpeg: () => Promise.resolve({ code: 0, stderr: "" }),
      },
    ).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
});
