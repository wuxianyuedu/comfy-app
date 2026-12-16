/** Three.js headless 渲染执行器（P3-B②）。
 *
 *  流程：RenderPlan → esbuild bundle three 场景脚本 → 内联进 HTML →
 *  playwright-core 起 headless 浏览器逐帧截图 PNG → ffmpeg image2 合成 mp4。
 *
 *  安全边界（规格 §7）：不执行用户代码（脚本是本仓固定文件，数据走 JSON），
 *  页面 CSP 禁外链、不发起网络请求；spawn/启动全走数组参数，无 shell argv；
 *  超时 / 异常都收尾浏览器与 ffmpeg 进程；输出限帧数与尺寸。 */
import "server-only";

import { spawn } from "node:child_process";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { TRPCError } from "@trpc/server";
import type { BuildOptions, BuildResult } from "esbuild";
import { chromium, type Browser } from "playwright-core";

import { isRecord } from "~/lib/is-record";
import { createLogger } from "~/lib/core/logger";
import { isFFmpegAvailable } from "~/server/film/compose-film";
import { artifactUrl, filmsRoot } from "~/lib/media/output-paths";
import { base64PayloadOf } from "~/lib/media/data-url";
import { withTimeoutResult } from "~/lib/with-timeout";
import { errorText } from "~/lib/error-message";
import type { RenderPlan } from "~/lib/codefilm/render-plan";
import { buildThreePage, sampleFrames } from "~/lib/codefilm/three-page";

const log = createLogger("codefilm:render-three");

/** 每帧采样步长：72 帧默认抽到 18 帧（成本闸），避免长片起几百次截图。 */
const DEFAULT_FRAME_STEP = 4;
/** 最多渲染帧数（硬上限）。 */
const MAX_SAMPLED_FRAMES = 120;

export type RenderThreeInput = {
  /** 帧采样步长（缺省 4）；越大越省，越小越流畅。 */
  frameStep?: number;
  plan: RenderPlan;
  renderId: string;
};

export type RenderThreeResult = {
  clipUrl: string;
  outputPath: string;
  renderedFrames: number;
};

/** 依赖注入面（测试可替换浏览器 / ffmpeg）。 */
export type RenderThreeDeps = {
  ffmpegAvailable: () => Promise<boolean>;
  /** 打开浏览器并返回 page；测试可换成假 page。 */
  openPage: () => Promise<{
    close: () => Promise<void>;
    page: {
      evaluate: (fn: string, arg?: number) => Promise<string>;
      setContent: (
        html: string,
        options?: { waitUntil?: "load" | "domcontentloaded" },
      ) => Promise<void>;
    };
  }>;
  runFfmpeg: (args: Array<string>) => Promise<{ code: number; stderr: string }>;
};

function safeId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "codefilm";
}

/**
 * 浏览器落点根：`PLAYWRIGHT_BROWSERS_PATH` 优先，否则按**目标平台**的默认缓存目录。
 *
 * 回退只认 Windows 一次把每日档的全量 E2E 判红了（ISSUE #6749）：Linux 上装的是
 * `~/.cache/ms-playwright/chromium_headless_shell-<rev>/chrome-headless-shell-linux64/…`，
 * 而旧实现写死 `~/AppData/Local/ms-playwright` + `chrome-headless-shell-win64`，于是在
 * 那种机器上「明明装好了」也解析成 null —— 本地（Windows）绿、CI 红，正是这一族。
 *
 * @param {{env:Record<string,string|undefined>, home:string, platform:NodeJS.Platform}} probe 平台与落点输入
 * @returns {string[]} 按优先级排的候选根（第一个是权威，其余是兜底）
 */
function browserCacheRoots(probe: {
  env: Record<string, string | undefined>;
  home: string;
  platform: NodeJS.Platform;
}): Array<string> {
  const { platform, env, home } = probe;
  const configured = String(env.PLAYWRIGHT_BROWSERS_PATH ?? "").trim();
  if (configured !== "") {
    return [configured];
  }
  if (platform === "win32") {
    /* `||` 而不是三元：`!== ""` 那种写法会撞已清零的 `no-negated-condition`（#6759 同款）。 */
    const base = String(env.LOCALAPPDATA ?? "").trim() || path.join(home, "AppData", "Local");
    return [path.join(base, "ms-playwright")];
  }
  if (platform === "darwin") {
    return [path.join(home, "Library", "Caches", "ms-playwright")];
  }
  const base = String(env.XDG_CACHE_HOME ?? "").trim() || path.join(home, ".cache");
  return [path.join(base, "ms-playwright")];
}

/**
 * 在**一个**落点根下按形状找 headless shell：只认前缀 `chromium_headless_shell-`
 * 与 `chrome-headless-shell*` 目录，不写死版本号，也不写死 `-win64` 那一段
 * （`-linux64` / `-mac-arm64` 是同族的不同后缀）。
 *
 * 只读、可失败：根、目录项任一读不到都按「这一档没有」处理（回 null），不抛。
 *
 * @param {string} root 落点根
 * @param {NodeJS.Platform} platform 目标平台（决定可执行文件名）
 * @returns {string|null} 找到给绝对路径，否则 null
 */
function findHeadlessShell(root: string, platform: NodeJS.Platform): string | null {
  if (!existsSync(root)) {
    return null;
  }
  const exe = platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  let versioned: Array<string>;
  try {
    /* 同步列目录只在这里做一次；找不到返回 null，调用点给明确错误。 */
    versioned = readdirSync(root).filter((entry) => entry.startsWith("chromium_headless_shell-"));
  } catch {
    return null;
  }
  for (const dir of versioned) {
    const base = path.join(root, dir);
    let children: Array<string>;
    try {
      children = readdirSync(base);
    } catch {
      continue;
    }
    for (const child of children) {
      if (!child.startsWith("chrome-headless-shell")) {
        continue;
      }
      const candidate = path.join(base, child, exe);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * 解析可用的 Chromium 可执行文件：优先 playwright 认的那一份，回退到 headless shell。
 *
 * `probe` 是**用例的注入面**：给了它就完全按给的那个平台 / 环境 / home 判定（不读本机
 * `chromium.executablePath()`），否则按真机。这样「Linux 落点能不能命中」可以在 Windows
 * 上被真判——否则这条修法只有下一次 GA 每日档才能被验，而那不是一次能复算的判据。
 *
 * @param {{env?:Record<string,string|undefined>, home?:string, platform?:NodeJS.Platform}} [probe] 平台与落点注入（用例用）
 * @returns {string|null} 找到给绝对路径，否则 null（调用点转成 PRECONDITION_FAILED）
 */
export function resolveBrowserExecutable(probe?: {
  env?: Record<string, string | undefined>;
  home?: string;
  platform?: NodeJS.Platform;
}): string | null {
  const injected = probe !== undefined;
  const platform = probe?.platform ?? process.platform;
  const env = probe?.env ?? process.env;
  const home = probe?.home ?? os.homedir();
  if (!injected) {
    const preferred = chromium.executablePath();
    if (existsSync(preferred)) {
      return preferred;
    }
  }
  for (const root of browserCacheRoots({ env, home, platform })) {
    const hit = findHeadlessShell(root, platform);
    if (hit !== null) {
      return hit;
    }
  }
  return null;
}

/** esbuild 运行时形状守卫：只认导出 build 函数的对象（类型从 esbuild 包读取，运行时不静态 import）。 */
function isEsbuildModule(
  value: unknown,
): value is { build: (options: BuildOptions) => Promise<BuildResult> } {
  return isRecord(value) && typeof value.build === "function";
}

/** bundle three 场景脚本为内联 JS（esbuild 是既有依赖，纯本地）。 */
async function bundleSceneScript(): Promise<string> {
  /* 运行时 require 而非顶层 import（ISSUE #5366）：Turbopack 会把 esbuild 原生包
   * （@esbuild/win32-x64 的 README.md / esbuild.exe）当模块解析，dev 全路由 500。
   * createRequire 让 esbuild 只在真正 bundle 时才加载，不进静态模块图。 */
  const nodeRequire = createRequire(import.meta.url);
  const loaded: unknown = nodeRequire("esbuild");
  if (!isEsbuildModule(loaded)) {
    throw new Error("esbuild 不可用：本地构建器没有 build 入口");
  }
  const scriptPath = path.join(process.cwd(), "src", "server", "codefilm", "three-page-script.ts");
  const result = await loaded.build({
    entryPoints: [scriptPath],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2020",
    minify: true,
    logLevel: "silent",
  });
  const text = result.outputFiles?.[0]?.text;
  if (text === undefined) {
    throw new Error("three 场景脚本 bundle 为空");
  }
  return text;
}

/** 真 3D 渲染：逐帧 PNG → ffmpeg 合成 mp4。 */
export async function renderThree(input: RenderThreeInput, deps?: Partial<RenderThreeDeps>) {
  const { plan } = input;
  const available = deps?.ffmpegAvailable ?? isFFmpegAvailable;
  if (!(await available())) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "未检测到 ffmpeg：请安装并配置 FFMPEG_BIN 后再渲染",
    });
  }

  const frames = sampleFrames(plan, input.frameStep ?? DEFAULT_FRAME_STEP).slice(
    0,
    MAX_SAMPLED_FRAMES,
  );
  if (frames.length === 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "渲染计划没有可采样的帧" });
  }

  const bundled = await bundleSceneScript();
  const html = buildThreePage(plan, bundled);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codefilm-three-"));
  const realOpenPage =
    deps?.openPage ??
    (async () => {
      const executablePath = resolveBrowserExecutable();
      if (executablePath === null) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            `未找到 Chromium（${process.platform}）：请安装 Playwright 浏览器后再使用 three 渲染后端 —— ` +
            "补它：pnpm exec playwright install chromium chromium-headless-shell",
        });
      }
      const browser: Browser = await chromium.launch({
        executablePath,
        args: ["--no-sandbox", "--disable-gpu-sandbox", "--use-gl=swiftshader"],
      });
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      return { page, close: () => browser.close() };
    });

  let session: Awaited<ReturnType<typeof realOpenPage>> | undefined;
  try {
    session = await realOpenPage();
    await session.page.setContent(html, { waitUntil: "load" });
    for (const [seq, frame] of frames.entries()) {
      /* 帧号是服务端从 RenderPlan 整数生成的，拼进表达式不含外来字符串；
       * playwright 的字符串 evaluate 按表达式求值，这样拿到的才是 dataURL。 */
      // oxlint-disable-next-line eslint/no-await-in-loop -- 逐帧渲染须按帧序，下一帧覆盖上一帧画布
      const dataUrl = await session.page.evaluate(`window.__renderFrame(${frame})`, undefined);
      const base64 = typeof dataUrl === "string" ? base64PayloadOf(dataUrl) : null;
      if (base64 === null) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `第 ${frame} 帧画布导出失败：不是合法的 PNG data URL`,
        });
      }
      const fileName = `frame_${String(seq).padStart(4, "0")}.png`;
      // oxlint-disable-next-line eslint/no-await-in-loop -- 帧文件逐张落盘，ffmpeg image2 按序读取
      await fs.writeFile(path.join(tmpDir, fileName), Buffer.from(base64, "base64"));
    }
  } finally {
    if (session !== undefined) {
      await session.close();
    }
  }

  await fs.mkdir(filmsRoot(), { recursive: true });
  const fileName = `${safeId(input.renderId)}.mp4`;
  const outputPath = path.join(filmsRoot(), fileName);
  const fps = Math.max(1, Math.round(plan.fps / (input.frameStep ?? DEFAULT_FRAME_STEP)));
  const run =
    deps?.runFfmpeg ??
    (async (args: Array<string>) => {
      const cp = spawn(process.env.FFMPEG_BIN ?? "ffmpeg", args);
      let stderr = "";
      cp.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      return withTimeoutResult(
        new Promise<{ code: number; stderr: string }>((resolve) => {
          cp.on("close", (code) => {
            resolve({ code: code ?? -1, stderr });
          });
          cp.on("error", () => {
            resolve({ code: -2, stderr: "spawn error" });
          });
        }),
        180_000,
        { code: -1, stderr: "timeout" },
        {
          onTimeout: () => {
            cp.kill("SIGKILL");
          },
        },
      );
    });
  const result = await run([
    "-y",
    "-framerate",
    String(fps),
    "-i",
    path.join(tmpDir, "frame_%04d.png"),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    outputPath,
  ]);
  if (result.code !== 0) {
    log.warn("three 渲染 ffmpeg 合成失败", { id: input.renderId, code: result.code });
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(new Error(result.stderr), "three 渲染合成失败"),
    });
  }
  await fs.rm(tmpDir, { recursive: true, force: true });
  return { clipUrl: artifactUrl(["films", fileName]), outputPath, renderedFrames: frames.length };
}
