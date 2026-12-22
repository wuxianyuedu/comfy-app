/* sequential-await: 顺序依赖：按镜序检查片段并逐镜写回，保证缺镜清单有序 */
/**
 * 工坊 MCP 成片合成 -> 应用内成片管线。
 *
 * 工坊镜头已有视频片段（可能来自 API 通道的远程地址、ComfyUI 或人工资产），
 * 这里不再自行拼 ffmpeg：校验片段是否齐全、把远程/普通本地文件收进产物根，
 * 建一条应用 Film 记录并复用已有片段，再交给 `composeFilm` 做统一转码、
 * 音轨混音、字幕、ffprobe 质量闸与交付自检。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import { FILM_COMPOSE_SIZE } from "~/lib/film/film-size";
import { fixed } from "~/lib/number-format";
import { safeFileNameSegment } from "~/lib/safe-name";
import {
  artifactDiskPath,
  artifactUrl,
  generatedRoot,
  isWithinGeneratedRoot,
} from "~/lib/media/output-paths";
import { toSizeSpec, type SizeSpec } from "~/lib/media/size-presets";
import { isUnsafeOutboundUrlError, safeFetch } from "~/lib/network/outbound-url-core";
import * as workshopRepo from "~/server/workshop/repository";
import type { CompositionPlan } from "~/server/workshop/final-compose";

import { composeFilm } from "./compose-film";
import { createFilmFromProject } from "./film-create";

const COMPOSE_RATIO = "16:9 横屏";
const MAX_CLIP_BYTES = 512 * 1024 * 1024;
const VIDEO_EXTENSIONS = new Set(["m4v", "mkv", "mov", "mp4", "webm"]);

const RESOLUTION_ALIASES: Record<string, string> = {
  "1k": "1k",
  "2k": "2k",
  "2160p": "4k",
  "4k": "4k",
  "720p": "1k",
  "1440p": "2k",
  uhd: "4k",
};

/* 1k/2k/4k 场景表没有 1080p 档；用等价「比例 + 百万像素 + 倍数 8」表达，
 * 换算结果恰为 1920×1080（不扩全局档位表，也不改其它场景的尺寸目录）。 */
const FULL_HD_SIZE: SizeSpec = toSizeSpec({
  clarity: `${fixed((1920 * 1080) / 1_000_000, 4) ?? "2.0736"}M`,
  multiple: 8,
  ratio: COMPOSE_RATIO,
});

export type WorkshopComposeInput = {
  fps?: number;
  resolution?: string;
  strict?: boolean;
  title?: string;
};

export type WorkshopMissingShot = {
  order: number;
  reason: string;
  shotId: string;
};

export type WorkshopComposeOutcome = {
  error?: string;
  filmId?: string;
  missingShots: Array<WorkshopMissingShot>;
  outputPath?: string;
  planPath: string;
  renderNote?: string;
  status: "failed" | "succeeded";
};

/** 解析成片分辨率入参：支持尺寸表的 1k/2k/4k 与常见视频档位别名，缺省 16:9 1k。 */
export function resolveComposeSizeSpec(resolution?: string): SizeSpec {
  if (resolution === undefined || resolution.trim() === "") {
    return FILM_COMPOSE_SIZE;
  }
  const key = resolution.trim().toLowerCase();
  if (key === "1080p" || key === "fhd") {
    return FULL_HD_SIZE;
  }
  const tier = RESOLUTION_ALIASES[key];
  if (tier === undefined) {
    throw new Error(
      `不支持的成片分辨率：${resolution}（可选 1k/2k/4k 或别名 720p/1080p/1440p/2160p/4K）`,
    );
  }
  return toSizeSpec({ ratio: COMPOSE_RATIO, clarity: tier });
}

function resolveComposeFps(fps?: number): number | undefined {
  if (fps === undefined) {
    return undefined;
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) {
    throw new Error(`成片帧率必须是 1–120 的整数：${String(fps)}`);
  }
  return fps;
}

function missingShotsMessage(missing: ReadonlyArray<WorkshopMissingShot>): string {
  const detail = missing
    .map((item) => `第 ${item.order} 镜（${item.shotId}）：${item.reason}`)
    .join("；");
  return `缺镜，无法合成成片：${detail}。请先补齐/重新生成这些镜头后重试`;
}

function safeSegment(value: string): string {
  const cleaned = safeFileNameSegment(value);
  return cleaned === "" ? "clip" : cleaned;
}

function videoExtensionOf(value: string): string {
  const ext = path.extname(value).replace(/^\./, "").toLowerCase();
  return VIDEO_EXTENSIONS.has(ext) ? ext : "mp4";
}

function remoteExtensionOf(ref: string): string {
  try {
    const pathname = new URL(ref).pathname;
    return videoExtensionOf(path.basename(pathname));
  } catch {
    return "mp4";
  }
}

function clipDestination(
  sessionId: string,
  order: number,
  shotId: string,
  extension: string,
): { absolute: string; url: string } {
  const sessionDir = safeSegment(sessionId);
  const filename = `${String(order).padStart(2, "0")}-${safeSegment(shotId)}.${extension}`;
  const absolute = path.join(generatedRoot(), "workshop-compose", sessionDir, filename);
  if (!isWithinGeneratedRoot(absolute)) {
    throw new Error("成片片段落盘路径越出产物根");
  }
  return { absolute, url: artifactUrl(["workshop-compose", sessionDir, filename]) };
}

async function copyLocalClip(
  sessionId: string,
  order: number,
  shotId: string,
  localPath: string,
): Promise<string | null> {
  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stat = await fs.stat(localPath);
  } catch {
    return null;
  }
  if (!stat.isFile()) {
    return null;
  }
  const destination = clipDestination(sessionId, order, shotId, videoExtensionOf(localPath));
  await fs.mkdir(path.dirname(destination.absolute), { recursive: true });
  await fs.copyFile(localPath, destination.absolute);
  return destination.url;
}

async function downloadRemoteClip(
  sessionId: string,
  order: number,
  shotId: string,
  ref: string,
): Promise<string> {
  const res = await safeFetch(ref, {
    scenario: "remote-media",
    timeoutMs: 120_000,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const contentLength = res.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_CLIP_BYTES) {
      throw new Error("远程片段超过 512MB 上限");
    }
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new Error("远程片段内容为空");
  }
  if (buffer.byteLength > MAX_CLIP_BYTES) {
    throw new Error("远程片段超过 512MB 上限");
  }
  const destination = clipDestination(sessionId, order, shotId, remoteExtensionOf(ref));
  await fs.mkdir(path.dirname(destination.absolute), { recursive: true });
  await fs.writeFile(destination.absolute, buffer);
  return destination.url;
}

async function prepareClip(
  sessionId: string,
  order: number,
  shotId: string,
  clipUrl: string | null,
): Promise<{ reason?: string; url?: string }> {
  const ref = clipUrl?.trim() ?? "";
  if (ref === "") {
    return { reason: "没有视频片段（只有图片或尚未生成视频）" };
  }
  if (ref.startsWith("task:")) {
    return { reason: `视频任务尚未完成（${ref}）` };
  }
  if (/^https?:\/\//i.test(ref)) {
    try {
      return { url: await downloadRemoteClip(sessionId, order, shotId, ref) };
    } catch (error) {
      const detail = isUnsafeOutboundUrlError(error)
        ? error.message
        : errorText(error, "远程片段拉取失败");
      return { reason: `远程片段拉取失败：${detail}` };
    }
  }
  if (ref.startsWith("file://")) {
    try {
      const localPath = fileURLToPath(ref);
      const url = await copyLocalClip(sessionId, order, shotId, localPath);
      return url === null ? { reason: `视频文件不存在：${localPath}` } : { url };
    } catch {
      return { reason: `file 地址无效：${ref}` };
    }
  }
  const artifactPath = artifactDiskPath(ref);
  if (artifactPath !== null) {
    try {
      const stat = await fs.stat(artifactPath);
      if (stat.isFile()) {
        return { url: ref };
      }
    } catch {
      /* catch-ignore: 文件不存在时统一返回可读的缺镜原因，不视为异常 */
    }
    return { reason: `视频文件不存在：${ref}` };
  }
  const localPath = path.isAbsolute(ref) ? ref : path.resolve(process.cwd(), ref);
  const url = await copyLocalClip(sessionId, order, shotId, localPath);
  return url === null ? { reason: `视频文件不存在：${ref}` } : { url };
}

async function inspectCompositionClips(
  sessionId: string,
  plan: CompositionPlan,
): Promise<{
  clipByOrder: Map<number, string>;
  missing: Array<WorkshopMissingShot>;
}> {
  const clipByOrder = new Map<number, string>();
  const missing: Array<WorkshopMissingShot> = [];
  for (const segment of plan.segments) {
    const prepared = await prepareClip(sessionId, segment.order, segment.shotId, segment.clipUrl);
    if (prepared.url === undefined) {
      missing.push({
        order: segment.order,
        reason: prepared.reason ?? "视频片段不可用",
        shotId: segment.shotId,
      });
    } else {
      clipByOrder.set(segment.order, prepared.url);
    }
  }
  return { clipByOrder, missing };
}

async function markFilmFailedQuietly(filmId: string, message: string): Promise<void> {
  try {
    await filmRepository.markFailed(filmId, message);
  } catch (error) {
    logger.warn(
      `[workshop-compose] 标记影片失败时写入失败（film=${filmId}）：${errorText(error, "标记影片失败")}`,
    );
  }
}

async function bindFilmShots(args: {
  clipByOrder: Map<number, string>;
  filmId: string;
  plan: CompositionPlan;
  sessionId: string;
}): Promise<void> {
  const { clipByOrder, filmId, plan, sessionId } = args;
  const rows = await filmShotRepository.listByFilm(filmId);
  const rowByShotId = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.shotId !== null && row.shotId !== "") {
      rowByShotId.set(row.shotId, row);
    }
  }
  const state = await workshopRepo.getSession(sessionId);
  const sessionShotById = new Map((state?.shots ?? []).map((shot) => [shot.id, shot]));
  for (const [index, segment] of plan.segments.entries()) {
    const row =
      rowByShotId.get(segment.shotId) ?? rows.find((candidate) => candidate.order === index);
    if (row === undefined) {
      throw new Error(`应用项目缺少工坊镜头：第 ${segment.order} 镜（${segment.shotId}）`);
    }
    const clipUrl = clipByOrder.get(segment.order);
    if (clipUrl === undefined) {
      await filmShotRepository.markFailed(row.id);
      continue;
    }
    const audioUrl = sessionShotById.get(segment.shotId)?.audioUrl;
    if (audioUrl !== undefined && audioUrl !== "") {
      await filmShotRepository.patchParams(row.id, { audioPath: audioUrl });
    }
    await filmShotRepository.updateFromTask(row.id, {
      duration: segment.durationSec,
      progress: 100,
      status: "SUCCEEDED",
      videoPath: clipUrl,
    });
  }
}

/**
 * 把工坊合成清单落到应用内成片管线。
 *
 * `strict !== false`（默认）时有任何缺镜就失败且不建片、不产出 MP4；
 * `strict: false` 时才按「其余可用镜头」合成，并在回包里保留缺镜清单。
 */
export async function runWorkshopCompose(args: {
  input: WorkshopComposeInput;
  plan: CompositionPlan;
  planPath: string;
  projectId: string;
  sessionId: string;
  userId: string;
}): Promise<WorkshopComposeOutcome> {
  const { input, plan, planPath, projectId, sessionId, userId } = args;
  let sizeSpec: SizeSpec;
  let fps: number | undefined;
  try {
    sizeSpec = resolveComposeSizeSpec(input.resolution);
    fps = resolveComposeFps(input.fps);
  } catch (error) {
    return {
      error: errorText(error, "成片参数无效"),
      missingShots: [],
      planPath,
      status: "failed",
    };
  }
  if (plan.segments.length === 0) {
    return {
      error: "没有可合成的镜头：请先完成分镜与视频片段",
      missingShots: [],
      planPath,
      status: "failed",
    };
  }
  const { clipByOrder, missing } = await inspectCompositionClips(sessionId, plan);
  const strict = input.strict !== false;
  if (missing.length > 0 && strict) {
    return {
      error: missingShotsMessage(missing),
      missingShots: missing,
      planPath,
      status: "failed",
    };
  }

  let filmId: string;
  try {
    const created = await createFilmFromProject({
      ...(fps === undefined ? {} : { fps }),
      projectId,
      size: sizeSpec,
      subtitleOn: true,
      title: input.title,
      userId,
    });
    filmId = created.id;
  } catch (error) {
    return {
      error: errorText(error, "创建应用成片记录失败"),
      missingShots: missing,
      planPath,
      status: "failed",
    };
  }

  try {
    await bindFilmShots({ clipByOrder, filmId, plan, sessionId });
    await composeFilm(filmId);
    const film = await filmRepository.findById(filmId);
    const finalVideo = film?.finalVideo;
    if (
      film?.status === "DONE" &&
      finalVideo !== null &&
      finalVideo !== undefined &&
      finalVideo !== ""
    ) {
      return {
        filmId,
        missingShots: missing,
        outputPath: finalVideo,
        planPath,
        ...(missing.length > 0
          ? {
              renderNote: `缺镜 ${String(missing.length)} 镜；已按 strict=false 用其余镜头合成`,
            }
          : {}),
        status: "succeeded",
      };
    }
    return {
      error: film?.error ?? `成片合成未完成（影片状态：${film?.status ?? "未知"}）`,
      filmId,
      missingShots: missing,
      planPath,
      status: "failed",
    };
  } catch (error) {
    const message = errorText(error, "成片合成失败");
    await markFilmFailedQuietly(filmId, message);
    return {
      error: message,
      filmId,
      missingShots: missing,
      planPath,
      status: "failed",
    };
  }
}
