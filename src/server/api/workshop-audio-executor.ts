/**
 * 工坊音频执行器：应用内可用的 TTS 工作流 / BGM 库读取、逐镜 TTS
 * 提交与回写、音频上传导入。单独成模块，避免 `workshop-media-executor.ts` 越行数硬闸。
 */
/* sequential-await: TTS 任务轮询与后台回写必须按轮读取任务终态后再落库，不能并发抢跑 */
import "server-only";
import { promises as fs } from "node:fs";
import { atomicWriteFile } from "../../../scripts/launcher-core/storage-root.mjs";
import path from "node:path";

import { logger } from "~/lib/core/logger";
import { clamp } from "~/lib/clamp";
import { taskRepository, workflowTemplateRepository } from "~/lib/core/repository";
import { errorText } from "~/lib/error-message";
import { isSafeBgmName } from "~/lib/film/bgm-name";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import { extForMime, extOfPath } from "~/lib/media/mime-ext";
import { safeFileNameSegment } from "~/lib/safe-name";
import {
  artifactUrl,
  filmBgmRoot,
  generatedRoot,
  isWithinGeneratedRoot,
} from "~/lib/media/output-paths";
import { isTerminalTaskStatus } from "~/lib/task-state";
import { isTtsWorkflowRow, voiceCatalogFromWorkflows } from "~/lib/workflow/workflow-catalog";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import { resolveVoice, ttsParamsOf, type VoiceBinding } from "~/server/film/voice-track";
import { readAudioSettings } from "~/server/workshop/audio-settings";
import * as workshopRepo from "~/server/workshop/repository";
import { setShotAudio } from "~/server/workshop/orchestrator-audio";

import type {
  SynthesizeShotAudioInput,
  SynthesizeShotAudioResult,
  UploadShotAudioInput,
  UploadShotAudioResult,
  WorkshopMediaExecutor,
  WorkshopVoiceCatalog,
} from "~/server/mcp/media-executor";

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "ogg", "opus", "wav", "webm"]);

function audioExtensionOf(value: string): string | undefined {
  const ext = extOfPath(value);
  return AUDIO_EXTENSIONS.has(ext) ? ext : undefined;
}

function audioPathOfTask(resultImages: unknown): string | undefined {
  const outputs = isUnknownArray(resultImages) ? resultImages : [];
  const audio =
    asRecord(outputs.find((item) => asRecord(item)?.["mediaType"] === "audio")) ??
    asRecord(outputs[0]);
  const localPath = audio?.["localPath"];
  return typeof localPath === "string" && localPath !== "" ? localPath : undefined;
}

export async function listVoicesForSession(
  userId: string | undefined,
): Promise<WorkshopVoiceCatalog> {
  if (userId === undefined || userId === "") {
    throw new Error("无法解析会话归属用户，无法读取 TTS 工作流与音色目录");
  }
  let workflows: Awaited<ReturnType<typeof workflowTemplateRepository.listByUser>>;
  try {
    workflows = await workflowTemplateRepository.listByUser(userId);
  } catch (error) {
    throw new Error(errorText(error, "列出 TTS 工作流目录失败"), { cause: error });
  }
  const ttsRows = workflows.filter((wf) => isTtsWorkflowRow(wf));
  const ttsWorkflows: WorkshopVoiceCatalog["ttsWorkflows"] = ttsRows.map((wf) => ({
    id: wf.id,
    name: wf.name,
    taskType: wf.taskType,
  }));
  const bgmTracks: Array<string> = [];
  try {
    const entries = await fs.readdir(filmBgmRoot(), { withFileTypes: true });
    for (const entry of entries) {
      if (
        entry.isFile() &&
        isSafeBgmName(entry.name) &&
        audioExtensionOf(entry.name) !== undefined
      ) {
        bgmTracks.push(entry.name);
      }
    }
  } catch (error) {
    const code = asRecord(error)?.["code"];
    if (code !== "ENOENT") {
      throw new Error(errorText(error, "读取 BGM 目录失败"), { cause: error });
    }
  }
  return {
    bgmTracks: bgmTracks.sort(),
    ttsWorkflows,
    voiceCatalog: voiceCatalogFromWorkflows(ttsRows),
  };
}

function resolveTtsWorkflowId(
  explicit: string | undefined,
  saved: string | undefined,
  catalog: WorkshopVoiceCatalog,
): string {
  const chosen = explicit !== undefined && explicit !== "" ? explicit : saved;
  if (chosen !== undefined && chosen !== "") {
    return chosen;
  }
  const first = catalog.ttsWorkflows[0];
  if (first !== undefined) {
    return first.id;
  }
  throw new Error(
    "未找到可用的 TTS 工作流：请传 ttsWorkflowId，或在工坊工作流库导入名称/类型含 TTS/Audio/Voice/配音/语音 的工作流",
  );
}

async function waitAudioTaskAndWriteBack(
  taskId: string,
  sessionId: string,
  shotId: string,
): Promise<void> {
  const deadline = Date.now() + 5 * 60_000;
  for (;;) {
    const row = await taskRepository.findExecutionProgress(taskId);
    if (!row) {
      return;
    }
    if (isTerminalTaskStatus(row.status)) {
      if (row.status === "SUCCEEDED") {
        const audioUrl = audioPathOfTask(row.resultImages);
        if (audioUrl !== undefined) {
          await setShotAudio(sessionId, { audioUrl, shotId }).catch((error: unknown) => {
            logger.warn(
              `[workshop-audio] 后台回写镜头音频失败 ${shotId}：${errorText(error, "未知错误")}`,
            );
          });
        }
      }
      return;
    }
    if (Date.now() > deadline) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

async function pollAudioTask(
  taskId: string,
  waitMs: number,
): Promise<{ audioUrl?: string; error?: string; status: "failed" | "pending" | "succeeded" }> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const row = await taskRepository.findExecutionProgress(taskId);
    if (!row) {
      return { error: "TTS 任务不存在（可能被删除）", status: "failed" };
    }
    if (row.status === "SUCCEEDED") {
      const audioUrl = audioPathOfTask(row.resultImages);
      if (audioUrl === undefined) {
        return { error: "TTS 任务成功但没有音频产物", status: "failed" };
      }
      return { audioUrl, status: "succeeded" };
    }
    if (row.status === "FAILED" || row.status === "TIMEOUT" || row.status === "CANCELLED") {
      return { error: row.error ?? `TTS 任务失败（${row.status}）`, status: "failed" };
    }
    if (Date.now() >= deadline) {
      return { status: "pending" };
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

export function createAudioMediaMethods(
  resolveOwner: (sessionId: string) => Promise<{ projectId: string; userId: string }>,
): {
  listVoices: NonNullable<WorkshopMediaExecutor["listVoices"]>;
  synthesizeShotAudio: NonNullable<WorkshopMediaExecutor["synthesizeShotAudio"]>;
  uploadShotAudio: NonNullable<WorkshopMediaExecutor["uploadShotAudio"]>;
} {
  return {
    async listVoices(input: { sessionId: string }): Promise<WorkshopVoiceCatalog> {
      let userId: string | undefined;
      try {
        userId = (await resolveOwner(input.sessionId)).userId;
      } catch {
        /* catch-ignore: 会话归属查不到时回落全部会话列表找 userId，不阻断音色目录读取 */
        const sessions = await workshopRepo.listSessions();
        userId = sessions.find((session) => session.id === input.sessionId)?.userId ?? undefined;
      }
      return listVoicesForSession(userId);
    },

    async synthesizeShotAudio(input: SynthesizeShotAudioInput): Promise<SynthesizeShotAudioResult> {
      try {
        const owner = await resolveOwner(input.sessionId);
        return await synthesizeShotAudioForSession(owner, input);
      } catch (error) {
        return { error: errorText(error, "逐镜配音失败"), shotId: input.shotId, status: "failed" };
      }
    },

    async uploadShotAudio(input: UploadShotAudioInput): Promise<UploadShotAudioResult> {
      return uploadShotAudioForSession(input);
    },
  };
}

type ShotAudioFailure = {
  error: string;
  shotId: string;
  status: "failed";
};

function failureOf(shotId: string, error: string): ShotAudioFailure {
  return { error, shotId, status: "failed" };
}

async function requireSessionShot(input: {
  sessionId: string;
  shotId: string;
}): Promise<ShotAudioFailure | null> {
  const state = await workshopRepo.getSession(input.sessionId);
  if (!state) {
    return failureOf(input.shotId, `工坊会话不存在：${input.sessionId}`);
  }
  if (!state.shots.some((shot) => shot.id === input.shotId)) {
    return failureOf(input.shotId, `镜头不存在：${input.shotId}`);
  }
  return null;
}

function buildSynthesisVoice(
  baseVoice: VoiceBinding,
  input: SynthesizeShotAudioInput,
  language: string,
): VoiceBinding {
  const speed =
    input.speed !== undefined && Number.isFinite(input.speed) && input.speed > 0
      ? { speed: input.speed }
      : {};
  const timbre =
    input.voiceId !== undefined && input.voiceId !== "" ? { timbre: input.voiceId } : {};
  const merged: VoiceBinding = { ...baseVoice, ...speed, ...timbre };
  if (language !== "" && merged.language === undefined) {
    return { ...merged, language };
  }
  return merged;
}

async function prepareSynthesis(
  userId: string,
  input: SynthesizeShotAudioInput,
): Promise<
  ShotAudioFailure | { language: string; text: string; voice: VoiceBinding; workflowId: string }
> {
  const state = await workshopRepo.getSession(input.sessionId);
  if (!state) {
    return failureOf(input.shotId, `工坊会话不存在：${input.sessionId}`);
  }
  const shot = state.shots.find((candidate) => candidate.id === input.shotId);
  if (!shot) {
    return failureOf(input.shotId, `镜头不存在：${input.shotId}`);
  }
  const text = (input.text ?? shot.dialogue ?? "").trim();
  if (text === "") {
    return failureOf(
      input.shotId,
      "该镜头没有台词：请传 text 或先用 workshop_set_storyboard 写入 dialogue",
    );
  }
  const settings = await readAudioSettings(input.sessionId);
  const catalog = await listVoicesForSession(userId);
  const workflowId = resolveTtsWorkflowId(input.ttsWorkflowId, settings.ttsWorkflowId, catalog);
  const baseVoice = resolveVoice(state.characters, shot.characterIds, shot.voice);
  return {
    language: settings.subtitles.language,
    text,
    voice: buildSynthesisVoice(baseVoice, input, settings.subtitles.language),
    workflowId,
  };
}

export async function synthesizeShotAudioForSession(
  owner: { projectId: string; userId: string },
  input: SynthesizeShotAudioInput,
): Promise<SynthesizeShotAudioResult> {
  try {
    const prepared = await prepareSynthesis(owner.userId, input);
    if ("error" in prepared) {
      return prepared;
    }
    await setShotAudio(input.sessionId, {
      shotId: input.shotId,
      language: prepared.language,
      text: prepared.text,
      ...(input.voiceId === undefined ? {} : { voiceId: input.voiceId }),
      ...(input.speed === undefined ? {} : { speed: input.speed }),
    });
    const { taskId } = await createWorkflowRunTask({
      projectId: owner.projectId,
      userId: owner.userId,
      workflowId: prepared.workflowId,
      values: ttsParamsOf({ dialogue: prepared.text, voice: prepared.voice }),
    });
    void waitAudioTaskAndWriteBack(taskId, input.sessionId, input.shotId);
    const waitSeconds = clamp(input.waitSeconds ?? 45, 1, 55);
    const polled = await pollAudioTask(taskId, waitSeconds * 1000);
    if (polled.status === "succeeded" && polled.audioUrl !== undefined) {
      await setShotAudio(input.sessionId, {
        audioUrl: polled.audioUrl,
        shotId: input.shotId,
      });
      return { audioUrl: polled.audioUrl, shotId: input.shotId, status: "succeeded", taskId };
    }
    if (polled.status === "failed") {
      return {
        error: polled.error ?? "TTS 任务失败",
        shotId: input.shotId,
        status: "failed",
        taskId,
      };
    }
    return { shotId: input.shotId, status: "pending", taskId };
  } catch (error) {
    return failureOf(input.shotId, errorText(error, "逐镜配音失败"));
  }
}

async function uploadAudioBytes(
  sessionId: string,
  shotId: string,
  bytes: Uint8Array,
  extension: string,
): Promise<string> {
  const sessionDir = safeFileNameSegment(sessionId) || "session";
  const segments = ["audio", "workshop", sessionDir];
  const dir = path.join(generatedRoot(), ...segments);
  const fileName = `${safeFileNameSegment(shotId) || "shot"}-${String(Date.now())}.${extension}`;
  const file = path.join(dir, fileName);
  if (!isWithinGeneratedRoot(file)) {
    throw new Error("音频落盘路径越出产物根");
  }
  await fs.mkdir(dir, { recursive: true });
  await atomicWriteFile(file, bytes);
  return artifactUrl([...segments, fileName]);
}

type AudioUploadPayload = { bytes: Uint8Array; extension: string };
type AudioUploadError = { error: string };

function readDataUrlUpload(dataUrl: string): AudioUploadError | AudioUploadPayload {
  const match = /^data:(?<mime>audio\/[\w.+-]+);base64,(?<data>[\s\S]+)$/.exec(dataUrl);
  if (match?.groups === undefined) {
    return { error: "dataUrl 需为 audio/*;base64 形式" };
  }
  const mime = match.groups["mime"] ?? "";
  const extension = extForMime(mime) ?? undefined;
  if (extension === undefined) {
    return { error: `不支持的音频 MIME：${mime}` };
  }
  return { bytes: Buffer.from(match.groups["data"] ?? "", "base64"), extension };
}

async function readPathUpload(localPath: string): Promise<AudioUploadError | AudioUploadPayload> {
  const resolved = path.resolve(localPath);
  const extension = audioExtensionOf(resolved);
  if (extension === undefined) {
    return { error: "仅支持 MP3 / WAV / M4A / AAC / FLAC / OGG / OPUS / WEBM 音频" };
  }
  const stat = await fs.stat(resolved).catch(() => null);
  if (stat === null || !stat.isFile()) {
    return { error: `音频文件不存在：${resolved}` };
  }
  if (stat.size > MAX_AUDIO_BYTES) {
    return { error: "音频大小不能超过 100MB" };
  }
  return { bytes: await fs.readFile(resolved), extension };
}

async function readAudioUploadPayload(
  input: UploadShotAudioInput,
): Promise<AudioUploadError | AudioUploadPayload> {
  if (input.dataUrl !== undefined && input.dataUrl !== "") {
    return readDataUrlUpload(input.dataUrl);
  }
  if (input.path !== undefined && input.path !== "") {
    return readPathUpload(input.path);
  }
  return { error: "需要 dataUrl 或 path 之一" };
}

export async function uploadShotAudioForSession(
  input: UploadShotAudioInput,
): Promise<UploadShotAudioResult> {
  try {
    const missing = await requireSessionShot(input);
    if (missing !== null) {
      return missing;
    }
    const payload = await readAudioUploadPayload(input);
    if ("error" in payload) {
      return failureOf(input.shotId, payload.error);
    }
    if (payload.bytes.byteLength === 0) {
      return failureOf(input.shotId, "音频内容为空");
    }
    if (payload.bytes.byteLength > MAX_AUDIO_BYTES) {
      return failureOf(input.shotId, "音频大小不能超过 100MB");
    }
    const audioUrl = await uploadAudioBytes(
      input.sessionId,
      input.shotId,
      payload.bytes,
      payload.extension,
    );
    await setShotAudio(input.sessionId, { audioUrl, shotId: input.shotId });
    return { audioUrl, shotId: input.shotId, status: "succeeded" };
  } catch (error) {
    return failureOf(input.shotId, errorText(error, "音频导入失败"));
  }
}
