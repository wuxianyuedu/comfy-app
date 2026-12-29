/** 代码渲染视频出口（P3-B 第一阶段）：RenderPlan → ffmpeg → mp4。
 *
 *  与 `compose-film.ts` 同一套 ffmpeg 地基（spawn + stderr tail + withTimeoutResult），
 *  但不新建队列 / 不建产物目录：输出落 `filmsRoot()`，URL 走 `artifactUrl()`。
 *  命令由 `compileFfmpegRender` 从声明式数据生成，argv 数组传参，不拼 shell、
 *  不执行用户代码 —— 守规格 §7 的「P3 之前不执行任意用户代码」红线。 */
import "server-only";

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";

import { TRPCError } from "@trpc/server";

import { createLogger } from "~/lib/core/logger";
import { createStderrTailSink, isFFmpegAvailable } from "~/server/film/compose-film";
import { artifactUrl, filmsRoot } from "~/lib/media/output-paths";
import { withTimeoutResult } from "~/lib/with-timeout";
import { errorText } from "~/lib/error-message";
import { compileFfmpegRender } from "~/lib/codefilm/render-filtergraph";
import type { RenderPlan } from "~/lib/codefilm/render-plan";

const log = createLogger("codefilm:render-video");

/** 输出 id 只允许安全字符（落盘名，不信调用方传路径）。 */
function safeId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "codefilm";
}

export type RenderVideoResult = {
  clipUrl: string;
  outputPath: string;
};

/** 一次渲染执行的最小依赖面（测试可注入假 ffmpeg）。 */
export type RenderVideoDeps = {
  ffmpegAvailable: () => Promise<boolean>;
  run: (args: Array<string>, outputPath: string) => Promise<{ code: number; stderr: string }>;
};

/** 真渲染：ffmpeg 写 mp4 到 filmsRoot，返回可访问的 URL。 */
export async function renderVideo(
  plan: RenderPlan,
  /** 输出文件名基（渲染标识，如 shot id / season id）。 */
  id: string,
  deps?: Partial<RenderVideoDeps>,
): Promise<RenderVideoResult> {
  const available = deps?.ffmpegAvailable ?? isFFmpegAvailable;
  if (!(await available())) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "未检测到 ffmpeg：请安装并配置 FFMPEG_BIN 后再渲染",
    });
  }

  await fs.mkdir(filmsRoot(), { recursive: true });
  const fileName = `${safeId(id)}.mp4`;
  const outputPath = path.join(filmsRoot(), fileName);
  const { args } = compileFfmpegRender(plan, outputPath);

  const run =
    deps?.run ??
    (async (argv: Array<string>) => {
      const bin = process.env["FFMPEG_BIN"] ?? "ffmpeg";
      const cp = spawn(/* turbopackIgnore: true */ bin, argv);
      const sink = createStderrTailSink();
      cp.stderr.on("data", sink.sink);
      return withTimeoutResult(
        new Promise<{ code: number; stderr: string }>((resolve) => {
          cp.on("close", (code) => {
            resolve({ code: code ?? -1, stderr: sink.text() });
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

  const result = await run(args, outputPath);
  if (result.code !== 0) {
    log.warn("ffmpeg 代码渲染失败", { id, code: result.code, err: result.stderr.slice(-400) });
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(new Error(result.stderr), "代码渲染失败"),
    });
  }
  return { clipUrl: artifactUrl(["films", fileName]), outputPath };
}
