/**
 * 视频阶段实测质检：把 `Shot.videoQC` 从「零生产者」接成真实读数。
 *
 * 本文件负责本地片段 / 定稿图的**可量化测量**（ffprobe 时长 + ffmpeg 原始灰度帧）：
 *   · durationSec：ffprobe 实测，不用计划时长冒充；
 *   · firstFrameHashMatches / firstFrameHammingDistance：首帧与定稿图的 64 位 dHash 汉明距离；
 *   · flickerScore / sampledFrames：2fps 采样的相邻帧平均像素差（0~1）。
 * 角色相似度 / 畸变 / 运动符合度来自多模态评审判定（`videoQcReadingFromReview`），
 * 无法从灰度帧可靠算出的项保持缺省 = 没量到，不编造。
 */
import "server-only";

import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";

import { logger } from "~/lib/core/logger";
import { artifactDiskPath, generatedRoot } from "~/lib/media/output-paths";
import { probeFilm, type FilmProbe } from "~/server/film/film-quality";

import { VIDEO_QC_THRESHOLDS, type VideoQcReading } from "~/lib/workshop/video-qc";

const DHASH_WIDTH = 9;
const DHASH_HEIGHT = 8;
const DHASH_BYTES = DHASH_WIDTH * DHASH_HEIGHT;
const FLICKER_WIDTH = 32;
const FLICKER_HEIGHT = 18;
const FLICKER_FRAME_BYTES = FLICKER_WIDTH * FLICKER_HEIGHT;
const MAX_RAW_BYTES = 16 * 1024 * 1024;
const HUNDRED_PERCENT = 10_000;

export type VideoQcMeasureInput = {
  clipUrl: string;
  expectedSec?: number | undefined;
  hasAudioPlan?: boolean | undefined;
  imageUrl?: string | undefined;
  root?: string | undefined;
};

/** 实测写回的读数片段（字段与 `VideoQcReading` 同源，缺项 = 没量到）。 */
export type VideoQcMeasurement = Partial<VideoQcReading>;

/** 从 9×8 灰度像素算 64 位 dHash（相邻像素变亮记 1）。 */
export function dHashBits(gray: Uint8Array): bigint {
  let bits = 0n;
  for (let row = 0; row < DHASH_HEIGHT; row += 1) {
    for (let col = 0; col < DHASH_WIDTH - 1; col += 1) {
      const index = row * DHASH_WIDTH + col;
      const left = gray[index] ?? 0;
      const right = gray[index + 1] ?? 0;
      const bit = left < right ? 1 : 0;
      bits = (bits << 1n) | BigInt(bit);
    }
  }
  return bits;
}

/** 两个 dHash 的汉明距离（0~64）。 */
export function hammingDistance(a: bigint, b: bigint): number {
  let value = a ^ b;
  let count = 0;
  while (value > 0n) {
    count += Number(value & 1n);
    value >>= 1n;
  }
  return count;
}

/** 相邻帧平均绝对灰度差（0~1）；少于 2 帧无法计算返回 undefined。 */
export function computeFlickerScore(frames: ReadonlyArray<Uint8Array>): number | undefined {
  if (frames.length < 2) {
    return undefined;
  }
  let total = 0;
  let comparisons = 0;
  for (let frameIndex = 1; frameIndex < frames.length; frameIndex += 1) {
    const current = frames[frameIndex];
    const previous = frames[frameIndex - 1];
    if (current === undefined || previous === undefined) {
      continue;
    }
    const length = Math.min(current.length, previous.length, FLICKER_FRAME_BYTES);
    if (length === 0) {
      continue;
    }
    let diff = 0;
    for (let i = 0; i < length; i += 1) {
      diff += Math.abs((current[i] ?? 0) - (previous[i] ?? 0));
    }
    total += diff / (length * 255);
    comparisons += 1;
  }
  if (comparisons === 0) {
    return undefined;
  }
  return Math.round((total / comparisons) * HUNDRED_PERCENT) / HUNDRED_PERCENT;
}

async function runFfmpegRaw(args: Array<string>): Promise<Uint8Array | null> {
  const bin = process.env["FFMPEG_BIN"] ?? "ffmpeg";
  return new Promise((resolve) => {
    const cp = spawn(/*turbopackIgnore: true*/ bin, args, { stdio: ["ignore", "pipe", "ignore"] });
    const chunks: Array<Buffer> = [];
    let bytes = 0;
    let settled = false;
    const finish = (value: Uint8Array | null) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
    };
    cp.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_RAW_BYTES) {
        cp.kill();
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    cp.on("error", () => {
      finish(null);
    });
    cp.on("close", (code) => {
      finish(code === 0 ? Buffer.concat(chunks) : null);
    });
  });
}

async function fileExists(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    return info.isFile();
  } catch {
    return false;
  }
}

async function dHashOfMedia(file: string): Promise<bigint | null> {
  const raw = await runFfmpegRaw([
    "-v",
    "error",
    "-i",
    file,
    "-vf",
    `scale=${DHASH_WIDTH}:${DHASH_HEIGHT},format=gray`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  if (raw === null || raw.length < DHASH_BYTES) {
    return null;
  }
  return dHashBits(raw.subarray(0, DHASH_BYTES));
}

async function sampledGrayFrames(file: string): Promise<Array<Uint8Array>> {
  const raw = await runFfmpegRaw([
    "-v",
    "error",
    "-i",
    file,
    "-vf",
    `fps=2,scale=${FLICKER_WIDTH}:${FLICKER_HEIGHT},format=gray`,
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  if (raw === null) {
    return [];
  }
  const frames: Array<Uint8Array> = [];
  for (let offset = 0; offset + FLICKER_FRAME_BYTES <= raw.length; offset += FLICKER_FRAME_BYTES) {
    frames.push(raw.subarray(offset, offset + FLICKER_FRAME_BYTES));
  }
  return frames;
}

function expectedDurationOf(rec: Record<string, unknown>): number | undefined {
  const duration = rec["duration"];
  return typeof duration === "number" && Number.isFinite(duration) && duration >= 0
    ? duration
    : undefined;
}

export function hasAudioPlanOf(rec: Record<string, unknown>): boolean {
  const audioUrl = typeof rec["audioUrl"] === "string" ? rec["audioUrl"].trim() : "";
  const dialogue = typeof rec["dialogue"] === "string" ? rec["dialogue"].trim() : "";
  return audioUrl !== "" || dialogue !== "";
}

export function expectedDurationOfShot(rec: Record<string, unknown>): number | undefined {
  return expectedDurationOf(rec);
}

async function measureFirstFrame(
  clipPath: string,
  imageUrl: string | undefined,
  root: string,
): Promise<Pick<VideoQcMeasurement, "firstFrameHammingDistance" | "firstFrameHashMatches">> {
  if (imageUrl === undefined || imageUrl.trim() === "") {
    return {};
  }
  const imagePath = artifactDiskPath(imageUrl.trim(), generatedRoot(root));
  if (imagePath === null || !(await fileExists(imagePath))) {
    return {};
  }
  const [clipHash, imageHash] = await Promise.all([
    dHashOfMedia(clipPath),
    dHashOfMedia(imagePath),
  ]);
  if (clipHash === null || imageHash === null) {
    return {};
  }
  const distance = hammingDistance(clipHash, imageHash);
  return {
    firstFrameHammingDistance: distance,
    firstFrameHashMatches: distance <= VIDEO_QC_THRESHOLDS.firstFrameHashMaxDistance,
  };
}

/** 实测一支本地片段；读不到（路径非法 / 文件不存在 / ffprobe 失败）时只返回已确认字段。 */
export async function measureVideoQc(input: VideoQcMeasureInput): Promise<VideoQcMeasurement> {
  const root = input.root ?? process.cwd();
  const base: VideoQcMeasurement = {
    hasAudio: input.hasAudioPlan === true,
    hasClip: true,
    ...(input.expectedSec === undefined ? {} : { expectedSec: input.expectedSec }),
  };
  const clipPath = artifactDiskPath(input.clipUrl, generatedRoot(root));
  if (clipPath === null || !(await fileExists(clipPath))) {
    return base;
  }
  const probe = await probeFilm(clipPath);
  if (probe === null) {
    logger.warn(`[video-qc] ffprobe 读取失败，视频质检时长 / 抽帧指标按没量到处理`);
    return base;
  }
  return measureLocalClip(clipPath, input, root, probe, base);
}

async function measureLocalClip(
  clipPath: string,
  input: VideoQcMeasureInput,
  root: string,
  probe: FilmProbe,
  base: VideoQcMeasurement,
): Promise<VideoQcMeasurement> {
  const next: VideoQcMeasurement = {
    ...base,
    hasAudio: input.hasAudioPlan === true || probe.hasAudio,
    hasClip: true,
  };
  if (probe.duration !== null && Number.isFinite(probe.duration)) {
    next.durationSec = Math.round(probe.duration * 1000) / 1000;
  }
  const [firstFrame, frames] = await Promise.all([
    measureFirstFrame(clipPath, input.imageUrl, root),
    sampledGrayFrames(clipPath),
  ]);
  Object.assign(next, firstFrame);
  const flicker = computeFlickerScore(frames);
  if (flicker !== undefined) {
    next.flickerScore = flicker;
  }
  if (frames.length > 0) {
    next.sampledFrames = frames.length;
  }
  if (
    next.durationSec !== undefined ||
    next.flickerScore !== undefined ||
    next.firstFrameHammingDistance !== undefined
  ) {
    next.measuredAt = new Date().toISOString();
  }
  return next;
}
