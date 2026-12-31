/** 程序化生产后端（P4-A）的**纯 Node 实现**（Node-safe core）：BlenderJob → headless Blender 渲帧 → ffmpeg 合成 mp4。
 *
 * 为什么与 `render-blender.ts` 拆开：那份带 `import "server-only"`（Next 侧入口的机器判据），
 * 而真机冒烟脚本（`scripts/renderer/blender/smoke.ts`）在纯 Node 下也要能 import 本执行器。
 * 声明留在入口、实现可被脚本复用 —— 与 `compose-film` / `compose-ffmpeg` 同一刀法。
 *
 * 与 `render-video.ts` / `render-three.ts` 同一层职责：吃一份**已经校验过**的声明式数据，
 * 产出一个可访问的片段。三处关键差异：
 *  - Blender 是**用户自备**的可执行文件（照 `comfyCliPython` 先例），启动前先探版本；
 *  - 渲染器是本仓固定载荷（`scripts/renderer/blender/driver.py` + `engine/`），
 *    **不执行任何用户代码**（规格 §7 的红线）；
 *  - 超时收尾必须杀整棵树（硬规则 3）：Blender 会拉起渲染子进程，单杀 leader 会留孤儿。
 */
import { spawn } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";

import { TRPCError } from "@trpc/server";

import { createLogger } from "~/lib/core/logger";
import { isRecord } from "~/lib/is-record";
import { createStderrTailSink } from "~/server/film/compose-ffmpeg";
import { artifactUrl, generatedRoot, filmsRoot } from "~/lib/media/output-paths";
import { killProcessTree } from "~/lib/process/kill-process-tree";
import { withTimeoutResult } from "~/lib/with-timeout";
import { errorText } from "~/lib/error-message";
import type { BlenderJob } from "~/lib/codefilm/blender-job";

import { RenderCancelledError, videoFiltersForOutline } from "./render-blender-pure";

const log = createLogger("codefilm:render-blender");

export { RenderCancelledError, videoFiltersForOutline } from "./render-blender-pure";

/** 渲染标识只允许安全字符（落盘名，不信调用方传路径）。 */
function safeId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "codefilm";
}

/** 帧目录里实际写出了多少张 PNG（只数不读，避免大图进内存）。 */
async function countFrames(dir: string): Promise<number> {
  const names = await fs.readdir(dir).catch(() => []);
  return names.filter((name) => /^f_\d{4}\.png$/.test(name)).length;
}

export type RenderBlenderResult = {
  clipUrl: string;
  durationMs: number;
  frames: number;
  outputPath: string;
  version: string;
};

/** 一次渲染的最小依赖面（测试注入假 Blender / 假 ffmpeg / 临时产物根）。 */
export type RenderBlenderDeps = {
  /** 已解析出来的 Blender 可执行文件（设置项 > 环境变量默认）。 */
  blenderBin: () => string;
  /** 仓内的固定载荷目录（含 driver.py 与 engine/）。 */
  engineDir: () => string;
  /** `blender --version` 的探测结果。 */
  ffmpegAvailable: () => Promise<boolean>;
  /** 驱动每写出一批帧时回报（`progress.json` 轮询；不传就不轮询）。 */
  onProgress?: ((done: number, total: number) => void) | undefined;
  probe: (bin: string) => Promise<{ message?: string | undefined; ok: boolean; version: string }>;
  /** 产物根（默认 `generated/`；测试指到临时目录）。 */
  root: () => string;
  /** 起驱动；默认实现含超时与整树回收。`signal` 由调用方给（取消 = 整树回收）。 */
  runDriver: (
    args: Array<string>,
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<{ code: number; stderr: string }>;
  runFfmpeg: (
    args: Array<string>,
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<{ code: number; stderr: string }>;
  /** 取消信号：中止即整树回收，抛 `RenderCancelledError`。 */
  signal?: AbortSignal | undefined;
  timeoutMs: number;
};

/** 默认的载荷目录：`COMFYAPP_BLENDER_ENGINE` > `<cwd>/scripts/renderer/blender`。 */
export function resolveBlenderEngineDir(cwd: string = process.cwd()): string {
  const configured = (process.env["COMFYAPP_BLENDER_ENGINE"] ?? "").trim();
  return configured === "" ? path.join(cwd, "scripts", "renderer", "blender") : configured;
}

/** 载荷缺失时的可执行提示（developer / 桌面两种形态分开说，照 comfy-cli 的签收口径）。 */
function missingEngineMessage(dir: string, driver: string): string {
  return (
    `找不到 Blender 渲染载荷：${driver}（目录 ${dir}）。` +
    "它随本仓分发（`scripts/renderer/blender/`）；如果你在桌包里运行，说明构建产物没有带上这一层——" +
    "请更新到包含该载荷的版本，或用 COMFYAPP_BLENDER_ENGINE 指向它的所在目录。"
  );
}

/** 探测 Blender 版本：解析 `Blender 5.3.0` 这类输出，要求主版本 ≥ 5（引擎按 5.x 的合成器与 AOV API 写成）。 */
async function defaultProbe(
  bin: string,
): Promise<{ message?: string; ok: boolean; version: string }> {
  return new Promise((resolve) => {
    const cp = spawn(bin, ["--version"], { timeout: 20_000 });
    let out = "";
    cp.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    cp.on("error", (error) => {
      resolve({ message: `启动 Blender 失败：${error.message}`, ok: false, version: "" });
    });
    cp.on("close", (code) => {
      const match = /Blender\s+(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)/.exec(out);
      if (code !== 0 || match === null) {
        resolve({
          message: `blender --version 输出里没有版本号（退出码 ${code}）`,
          ok: false,
          version: "",
        });
        return;
      }
      const parts = match.groups ?? {};
      const major = Number(parts["major"] ?? 0);
      const version = `${parts["major"] ?? "?"}.${parts["minor"] ?? "?"}.${parts["patch"] ?? "?"}`;
      if (major < 5) {
        resolve({ message: `Blender ${version} 低于引擎要求的主版本 5`, ok: false, version });
        return;
      }
      resolve({ ok: true, version });
    });
  });
}

/** 带超时、取消与整树回收的 spawn（Blender 与 ffmpeg 共用）。超时赛跑走 `~/lib/with-timeout`
 *  （P58 唯一出口）：定时器由它保证清掉，这里只负责「超时 / 取消那一刻杀整棵树」。 */
async function runWithTimeout(
  args: Array<string>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ code: number; stderr: string }> {
  const [bin, ...rest] = args;
  if (bin === undefined) {
    return { code: -2, stderr: "empty argv" };
  }
  if (signal?.aborted === true) {
    return { code: -3, stderr: "cancelled" };
  }
  const cp = spawn(/* turbopackIgnore: true */ bin, rest);
  const sink = createStderrTailSink();
  cp.stderr.on("data", sink.sink);
  const fallback = { code: -1, stderr: "" };
  /* 取消：先杀整棵树，close 事件随后带着 -3 的结论收口。 */
  const onAbort = (): void => {
    if (cp.pid !== undefined) {
      void killProcessTree({ detached: false, force: true, pid: cp.pid });
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const result = await withTimeoutResult(
      new Promise<{ code: number; stderr: string }>((resolve) => {
        cp.on("close", (code) => {
          if (signal?.aborted === true) {
            resolve({ code: -3, stderr: "cancelled" });
            return;
          }
          resolve({ code: code ?? -1, stderr: sink.text() });
        });
        cp.on("error", (error) => {
          resolve({ code: -2, stderr: `spawn 失败：${error.message}` });
        });
      }),
      timeoutMs,
      fallback,
      {
        onTimeout: () => {
          fallback.stderr = `${sink.text()}\n(超时 ${Math.round(timeoutMs / 1000)}s，已整树回收)`;
          if (cp.pid !== undefined) {
            void killProcessTree({ detached: false, force: true, pid: cp.pid });
          }
        },
      },
    );
    return result;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

/** 读驱动写的 `progress.json`（每 5 帧一次）；文件不在 / 形状不对当没有。 */
async function readDriverProgress(
  workDir: string,
): Promise<{ done: number; total: number } | null> {
  try {
    const raw = await fs.readFile(path.join(workDir, "progress.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return null;
    }
    const done = parsed["done"];
    const total = parsed["total"];
    if (typeof done !== "number" || typeof total !== "number" || total <= 0) {
      return null;
    }
    return { done, total };
  } catch {
    return null;
  }
}

/** 真渲染：写作业 → 起驱动 → 核帧数 → ffmpeg 出 mp4。 */
function resolveRenderBlenderDeps(
  job: BlenderJob,
  overrides: Partial<RenderBlenderDeps>,
): RenderBlenderDeps {
  return {
    /* 默认只读环境变量：设置模块会把 `~/env` 拖进来（它要在 Next 里跑），
     * 而本执行器也要能被脚本/冒烟在纯 Node 下 import。设置项的值由调用方注入。 */
    blenderBin: overrides.blenderBin ?? (() => process.env["COMFYAPP_BLENDER"] ?? ""),
    engineDir: overrides.engineDir ?? (() => resolveBlenderEngineDir()),
    ffmpegAvailable: overrides.ffmpegAvailable ?? (() => Promise.resolve(true)),
    probe: overrides.probe ?? defaultProbe,
    root: overrides.root ?? (() => generatedRoot()),
    runDriver: overrides.runDriver ?? runWithTimeout,
    runFfmpeg: overrides.runFfmpeg ?? runWithTimeout,
    onProgress: overrides.onProgress,
    signal: overrides.signal,
    timeoutMs: overrides.timeoutMs ?? Math.min(15 * 60_000, 60_000 + job.frames * 8000),
  };
}

type BlenderProbeResult = Awaited<ReturnType<RenderBlenderDeps["probe"]>>;

async function preflightBlenderRender(deps: RenderBlenderDeps): Promise<{
  bin: string;
  driver: string;
  probed: BlenderProbeResult;
}> {
  const bin = deps.blenderBin().trim();
  if (bin === "") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "没有配置 Blender：在「设置 → 创作后端 → Blender 可执行文件」里填绝对路径" +
        "（或设置环境变量 COMFYAPP_BLENDER），然后重试。",
    });
  }
  const probed = await deps.probe(bin);
  if (!probed.ok) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Blender 不可用：${probed.message ?? "版本探测失败"}（路径：${bin}）`,
    });
  }
  if (!(await deps.ffmpegAvailable())) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "未检测到 ffmpeg：帧序列要合成为 mp4，请安装并配置 FFMPEG_BIN 后重试",
    });
  }
  const engineDir = deps.engineDir();
  const driver = path.join(engineDir, "driver.py");
  if (!existsSync(driver) || !existsSync(path.join(engineDir, "engine", "__init__.py"))) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: missingEngineMessage(engineDir, driver),
    });
  }
  return { bin, driver, probed };
}

function startProgressTimer(
  workDir: string,
  onProgress: RenderBlenderDeps["onProgress"],
): ReturnType<typeof setInterval> | null {
  if (onProgress === undefined) {
    return null;
  }
  return setInterval(() => {
    void readDriverProgress(workDir)
      .then((progress) => {
        if (progress !== null) {
          onProgress(progress.done, progress.total);
        }
      })
      .catch(() => undefined);
  }, 1000);
}

async function driveBlenderRender(input: {
  bin: string;
  deps: RenderBlenderDeps;
  driver: string;
  framesDir: string;
  jobPath: string;
  workDir: string;
}): Promise<{ code: number; stderr: string }> {
  const { bin, deps, driver, framesDir, jobPath, workDir } = input;
  const progressTimer = startProgressTimer(workDir, deps.onProgress);
  try {
    return await deps.runDriver(
      [
        bin,
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        driver,
        "--",
        jobPath,
        framesDir,
      ],
      deps.timeoutMs,
      deps.signal,
    );
  } finally {
    if (progressTimer !== null) {
      clearInterval(progressTimer);
    }
  }
}

async function readBlenderFailure(workDir: string): Promise<string> {
  try {
    const raw = await fs.readFile(path.join(workDir, "failed.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && typeof parsed["error"] === "string") {
      return parsed["error"];
    }
    return "";
  } catch {
    return "";
  }
}

async function assertRenderRunSucceeded(input: {
  deps: RenderBlenderDeps;
  renderId: string;
  run: { code: number; stderr: string };
  workDir: string;
}): Promise<void> {
  const { deps, renderId, run, workDir } = input;
  if (run.code === -3 || deps.signal?.aborted === true) {
    throw new RenderCancelledError();
  }
  if (run.code !== 0) {
    const failure = await readBlenderFailure(workDir);
    log.warn("Blender 渲染失败", { code: run.code, renderId, tail: run.stderr.slice(-400) });
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(
        new Error([run.stderr, failure].filter(Boolean).join("\n")),
        "Blender 渲染失败",
      ),
    });
  }
}

async function verifyRenderedFrames(framesDir: string, expectedFrames: number): Promise<void> {
  const written = await countFrames(framesDir);
  if (written !== expectedFrames) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `渲染帧数不符：作业要求 ${expectedFrames} 帧，实际写出 ${written} 帧（目录 ${framesDir}）`,
    });
  }
}

async function encodeBlenderOutput(input: {
  deps: RenderBlenderDeps;
  framesDir: string;
  job: BlenderJob;
  outputPath: string;
  renderId: string;
}): Promise<void> {
  const { deps, framesDir, job, outputPath, renderId } = input;
  const encoded = await deps.runFfmpeg(
    [
      process.env["FFMPEG_BIN"] ?? "ffmpeg",
      "-y",
      "-framerate",
      String(job.fps),
      "-i",
      path.join(framesDir, "f_%04d.png"),
      /* 画面表现（L3）：极轻暗角 + 可选纸面颗粒 —— 编码一步做（改起来不用重渲，与 post 文件头的分工一致）。 */
      "-vf",
      videoFiltersForOutline(job.outline),
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    ],
    180_000,
    deps.signal,
  );
  if (encoded.code === -3) {
    throw new RenderCancelledError();
  }
  if (encoded.code !== 0) {
    log.warn("帧序列编码失败", { code: encoded.code, renderId, tail: encoded.stderr.slice(-300) });
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(new Error(encoded.stderr), "帧序列编码失败"),
    });
  }
}

export async function renderBlender(
  job: BlenderJob,
  renderId: string,
  overrides: Partial<RenderBlenderDeps> = {},
): Promise<RenderBlenderResult> {
  const deps = resolveRenderBlenderDeps(job, overrides);
  const { bin, driver, probed } = await preflightBlenderRender(deps);

  const workDir = path.join(deps.root(), "renders", safeId(renderId));
  const framesDir = path.join(workDir, "frames");
  await fs.rm(workDir, { force: true, recursive: true });
  await fs.mkdir(framesDir, { recursive: true });
  const jobPath = path.join(workDir, "job.json");
  await fs.writeFile(jobPath, JSON.stringify(job, null, 2), "utf8");

  const started = Date.now();
  const run = await driveBlenderRender({ bin, deps, driver, framesDir, jobPath, workDir });
  const elapsed = Date.now() - started;
  await assertRenderRunSucceeded({ deps, renderId, run, workDir });
  await verifyRenderedFrames(framesDir, job.frames);

  const filmsDir = filmsRoot(deps.root());
  await fs.mkdir(filmsDir, { recursive: true });
  const fileName = `${safeId(renderId)}.mp4`;
  const outputPath = path.join(filmsDir, fileName);
  await encodeBlenderOutput({ deps, framesDir, job, outputPath, renderId });
  /* 成片已落盘：帧序列是中间产物（1080p 每镜上百 MB），成功即删。
   * 失败 / 取消路径保留帧便于排障（上面的错误出口不会走到这里）。 */
  await fs.rm(framesDir, { force: true, recursive: true });

  return {
    clipUrl: artifactUrl(["films", fileName]),
    durationMs: elapsed,
    frames: job.frames,
    outputPath,
    version: probed.version,
  };
}
