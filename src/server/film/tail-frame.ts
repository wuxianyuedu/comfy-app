/**
 * 首尾帧跨镜接力（ISSUE #5212）：上一镜片段的尾帧抽出来当下一镜首帧，
 * 借鉴 LocalMiniDrama 的「抽尾帧接首帧」与 MiniMax H3 Director 的 seam-aware 续接。
 * 抽帧失败或上一镜没有片段时**回落既有首帧**，不阻断生成（这是增强，不是判据）。
 */
import "server-only";

import { mkdir } from "node:fs/promises";
import path from "node:path";

import { artifactDiskPath, artifactUrl, generatedRoot } from "~/lib/media/output-paths";
/* 抽帧参数与 ffmpeg 执行只有一份（纯 Node 核，工坊 / MCP 通道共用同一判据）。 */
import { extractTailFrame, tailFrameArgs } from "~/lib/media/tail-frame.server";
import { uniqueStamp } from "~/lib/unique-id";

export { tailFrameArgs };

/**
 * 从上一镜片段抽尾帧，返回可喂 `resolveFilmFirstFrame` 的产物地址；
 * 地址非法、ffmpeg 不在、抽帧失败都返回 null（调用方回落静态首帧）。
 */
export async function extractTailFrameUrl(
  clipUrl: string,
  root: string = process.cwd(),
): Promise<string | null> {
  const clip = artifactDiskPath(clipUrl, generatedRoot(root));
  if (clip === null) {
    return null;
  }
  const dir = path.join(generatedRoot(root), "films", "tail");
  try {
    await mkdir(dir, { recursive: true });
  } catch {
    return null;
  }
  const name = `${uniqueStamp("tail_")}.jpg`;
  const out = path.join(dir, name);
  return (await extractTailFrame(clip, out)) ? artifactUrl(["films", "tail", name]) : null;
}

/**
 * 从镜头里读「接力来源镜号」。只认字符串，形状不对就当没开接力。
 */
export function continuityFromOf(shot: { continuityFromShotId?: unknown }): string | null {
  const value = shot.continuityFromShotId;
  return typeof value === "string" && value !== "" ? value : null;
}
