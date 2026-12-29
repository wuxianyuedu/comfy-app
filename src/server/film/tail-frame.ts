/**
 * 首尾帧跨镜接力（ISSUE #5212）：上一镜片段的尾帧抽出来当下一镜首帧，
 * 借鉴 LocalMiniDrama 的「抽尾帧接首帧」与 MiniMax H3 Director 的 seam-aware 续接。
 * 抽帧失败或上一镜没有片段时**回落既有首帧**，不阻断生成（这是增强，不是判据）。
 */
/* sequential-await: 轮询来源镜状态需逐轮读取并等待间隔，不能并发跳过前序 */
import "server-only";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { artifactDiskPath, artifactUrl, generatedRoot } from "~/lib/media/output-paths";
import { SHOT_PARAM_KEYS } from "~/lib/film/shot-params";
import { asRecord } from "~/lib/is-record";
import { COMFY_JOB_ABSOLUTE_TIMEOUT_MS } from "~/lib/retry-policy";
import { sleep } from "~/lib/with-timeout";
/* 抽帧参数与 ffmpeg 执行只有一份（纯 Node 核，工坊 / MCP 通道共用同一判据）。 */
import { midFrameArgs, runFrameFfmpeg, tailFrameArgs } from "~/lib/media/tail-frame.server";
import { uniqueStamp } from "~/lib/unique-id";

/* 参数纯函数转出：成片侧既有导入面（tail-frame.test 与调用方）零改动。 */
export { midFrameArgs, tailFrameArgs };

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
  return (await runFrameFfmpeg(argsFor(clip, out))) === 0
    ? artifactUrl(["films", subdir, name])
    : null;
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

export type RelaySourceShot = {
  id: string;
  order?: number;
  shotId?: string | null;
  status: string;
  videoPath?: string | null;
};

/** 尾帧接力的来源镜 id：显式 `tailFrameShotId` 优先，其次建片透传的 `continuityFromShotId`。 */
export function relaySourceIdOfParams(params: unknown): string {
  const rec = asRecord(params);
  if (!rec) {
    return "";
  }
  const raw = rec[SHOT_PARAM_KEYS.tailFrameShotId] ?? rec[SHOT_PARAM_KEYS.continuityFromShotId];
  return typeof raw === "string" ? raw.trim() : "";
}

/** 在同一部影片的镜头里找接力来源；生产镜号 `shotId` 与行 id 都认，排除当前镜自身。 */
export function findRelaySourceShot<T extends RelaySourceShot>(
  shots: ReadonlyArray<T>,
  sourceId: string,
  current: { id?: string | null; shotId?: string | null } = {},
): T | undefined {
  return shots.find((shot) => {
    if (current.id !== undefined && current.id !== null && shot.id === current.id) {
      return false;
    }
    if (
      current.shotId !== undefined &&
      current.shotId !== null &&
      current.shotId !== "" &&
      shot.shotId === current.shotId
    ) {
      return false;
    }
    return shot.shotId === sourceId || shot.id === sourceId;
  });
}

/** 来源镜是否还在接力链前序（未产出 / 未终态）——是则不回落，等它出片段。 */
export function relaySourceIsPending(shot: Pick<RelaySourceShot, "status">): boolean {
  return shot.status === "IDLE" || shot.status === "QUEUED" || shot.status === "RUNNING";
}

export type TailFrameResolution = {
  clipUrl?: string | undefined;
  continuityNotice?: string | undefined;
  pending?: boolean | undefined;
  sourceId?: string | undefined;
};

export type ResolveTailFrameInput = {
  currentShotId?: string | null | undefined;
  currentShotRowId?: string | null | undefined;
  filmId?: string | null | undefined;
  params: unknown;
  pollMs?: number | undefined;
  timeoutMs?: number | undefined;
  wait?: boolean | undefined;
};

function parseRelayParams(params: Record<string, unknown>): {
  legacyClip: string;
  sourceId: string;
} {
  const rawId =
    params[SHOT_PARAM_KEYS.tailFrameShotId] ?? params[SHOT_PARAM_KEYS.continuityFromShotId];
  const sourceId = typeof rawId === "string" ? rawId.trim() : "";
  const legacyClip =
    typeof params["tailFrameFrom"] === "string" ? params["tailFrameFrom"].trim() : "";
  return { legacyClip, sourceId };
}

function relayFallback(sourceId: string, reason: string): TailFrameResolution {
  return {
    sourceId,
    continuityNotice: `尾帧接力：来源镜头 ${sourceId} ${reason} ⇒ 回落定稿首帧。`,
  };
}

function terminalSourceResolution(source: RelaySourceShot, sourceId: string): TailFrameResolution {
  if (source.status !== "SUCCEEDED" || (source.videoPath ?? "") === "") {
    return relayFallback(sourceId, "未产出片段");
  }
  return { clipUrl: source.videoPath ?? undefined, sourceId };
}

function relayWaitWindow(input: ResolveTailFrameInput): { deadline: number; pollMs: number } {
  const timeout = input.timeoutMs ?? COMFY_JOB_ABSOLUTE_TIMEOUT_MS;
  const pollMs = input.pollMs ?? 1000;
  return { deadline: Date.now() + timeout, pollMs };
}

/**
 * 生成时解析接力来源：现场读同片前序镜头的 `videoPath`；前序未终态时等待，
 * 终态仍无片段 / 抽帧失败时把回落读数交还调用方，不静默。
 */
export async function resolveFilmTailFrameSource(
  input: ResolveTailFrameInput,
): Promise<TailFrameResolution> {
  const params = asRecord(input.params) ?? {};
  const { legacyClip, sourceId } = parseRelayParams(params);
  if (sourceId === "") {
    return legacyClip === "" ? {} : { clipUrl: legacyClip };
  }
  if (input.filmId === undefined || input.filmId === null || input.filmId === "") {
    return relayFallback(sourceId, "缺少影片上下文");
  }
  const { filmShotRepository } = await import("~/lib/core/repository");
  const { deadline, pollMs } = relayWaitWindow(input);
  for (;;) {
    const shots = await filmShotRepository.listByFilm(input.filmId);
    const source = findRelaySourceShot(shots, sourceId, {
      id: input.currentShotRowId ?? null,
      shotId: input.currentShotId ?? null,
    });
    if (!source) {
      return relayFallback(sourceId, "不存在");
    }
    if (!relaySourceIsPending(source)) {
      return terminalSourceResolution(source, sourceId);
    }
    if (input.wait !== true) {
      return { pending: true, sourceId };
    }
    if (Date.now() >= deadline) {
      return relayFallback(sourceId, "等待超时");
    }
    await sleep(pollMs);
  }
}
