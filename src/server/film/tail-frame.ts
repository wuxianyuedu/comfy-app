/**
 * 首尾帧跨镜接力（ISSUE #5212）：上一镜片段的尾帧抽出来当下一镜首帧，
 * 借鉴 LocalMiniDrama 的「抽尾帧接首帧」与 MiniMax H3 Director 的 seam-aware 续接。
 * 抽帧失败或上一镜没有片段时**回落既有首帧**，不阻断生成（这是增强，不是判据）。
 */
import "server-only";

import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { artifactDiskPath, artifactUrl, generatedRoot } from "~/lib/media/output-paths";
import { uniqueStamp } from "~/lib/unique-id";

/** ffmpeg 抽最后一帧的参数（纯函数，便于用例钉住形状）。 */
export function tailFrameArgs(clip: string, out: string): Array<string> {
  return ["-y", "-sseof", "-0.15", "-i", clip, "-frames:v", "1", "-q:v", "2", out];
}

/** ffmpeg 抽指定时间点一帧的参数（表演参考取中段代表帧等）。 */
export function midFrameArgs(clip: string, out: string, seconds: number): Array<string> {
  const offset = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return ["-y", "-ss", String(offset), "-i", clip, "-frames:v", "1", "-q:v", "2", out];
}

async function runFfmpeg(args: Array<string>): Promise<{ code: number }> {
  const bin = process.env.FFMPEG_BIN ?? "ffmpeg";
  return new Promise((resolve) => {
    const cp = spawn(/*turbopackIgnore: true*/ bin, args, { stdio: "ignore" });
    cp.on("error", () => {
      resolve({ code: -1 });
    });
    cp.on("close", (code) => {
      resolve({ code: code ?? -1 });
    });
  });
}

async function extractFrameUrl(
  clipUrl: string,
  argsFor: (clip: string, out: string) => Array<string>,
  subdir: string,
  prefix: string,
  root: string,
): Promise<string | null> {
  const clip = artifactDiskPath(clipUrl, generatedRoot(root));
  if (clip === null) {
    return null;
  }
  const dir = path.join(generatedRoot(root), "films", subdir);
  try {
    await mkdir(dir, { recursive: true });
  } catch {
    return null;
  }
  const name = `${uniqueStamp(prefix)}.jpg`;
  const out = path.join(dir, name);
  const res = await runFfmpeg(argsFor(clip, out));
  return res.code === 0 ? artifactUrl(["films", subdir, name]) : null;
}

/**
 * 从上一镜片段抽尾帧，返回可喂 `resolveFilmFirstFrame` 的产物地址；
 * 地址非法、ffmpeg 不在、抽帧失败都返回 null（调用方回落静态首帧）。
 */
export async function extractTailFrameUrl(
  clipUrl: string,
  root: string = process.cwd(),
): Promise<string | null> {
  return extractFrameUrl(clipUrl, tailFrameArgs, "tail", "tail_", root);
}

/**
 * 从视频中段抽一张代表帧（表演参考用）；地址非法、ffmpeg 不在、抽帧失败返回 null。
 * 图生图阶段只吃这张静态帧，绝不把整段视频塞进图片参考槽。
 */
export async function extractMidFrameUrl(
  clipUrl: string,
  seconds: number,
  root: string = process.cwd(),
): Promise<string | null> {
  return extractFrameUrl(
    clipUrl,
    (clip, out) => midFrameArgs(clip, out, seconds),
    "frames",
    "frame_",
    root,
  );
}

/**
 * 从镜头里读「接力来源镜号」。只认字符串，形状不对就当没开接力。
 */
export function continuityFromOf(shot: { continuityFromShotId?: unknown }): string | null {
  const value = shot.continuityFromShotId;
  return typeof value === "string" && value !== "" ? value : null;
}
