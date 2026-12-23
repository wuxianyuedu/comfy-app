/**
 * 逐镜口型任务（ISSUE #6262）：把「首帧 + 该镜对白音轨」真正喂进 ComfyUI 的口型工作流。
 *
 * 为什么不是直接复用 `submitVideoViaComfyUI`：那条是同步等结果的（工坊 MCP 的手动通道），
 * 而自主 run 的逐镜视频必须落成**任务行**——监看 / 取消 / 失败只影响该镜 / 重启恢复都靠它。
 * 这里只做「上传音频 → 替换 {{audio}} → 落一条带 API 执行载荷的任务」，执行仍走既有派发链
 *（`executor-dispatch` 按载荷形状分派：有 `nodes` 的 UI 图 / 无 `nodes` 的 API 图）。
 */
import "server-only";

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";

import { kickQueue } from "~/lib/comfyui/executor-continuation";
import { resolveExecutorClaim } from "~/lib/comfyui/executor-mode";
import { taskRepository } from "~/lib/core/repository";
import { isRecord } from "~/lib/is-record";
import { artifactDiskPath } from "~/lib/media/output-paths";
/* 占位替换是纯函数层（生图 / i2v / 口型任务共用一份语义）。 */
import { substitutePlaceholders } from "~/lib/workshop/workflow-placeholder";
import { fetchToBuffer, uploadComfyImage } from "~/server/workshop/comfyui";

export type LipSyncVideoTaskInput = {
  /** 对白音轨地址：`/api/generated/...` 本地产物或可公网读取的 URL。 */
  audioRef: string;
  /** 已上传到 ComfyUI input 目录的首帧文件名（由 `resolveFilmFirstFrame` 产出）。 */
  imageName: string;
  negative?: string;
  /** 随镜头落的其它执行参数（frames / fps / duration / size…），供监看算时长。 */
  params?: Record<string, unknown>;
  projectId?: string | null;
  prompt: string;
  shotId?: string | null;
  /** 口型工作流模板（ComfyUI API 格式，含 {{prompt}}/{{image}}/{{audio}} 占位）。 */
  template: unknown;
  userId: string;
};

/** 从音轨引用推一个带正确扩展名的上传名；认不出就按 wav。 */
export function lipSyncAudioFileName(ref: string): string {
  const ext =
    /\.(?<ext>wav|mp3|flac|ogg|m4a)(?:\?|#|$)/i.exec(ref)?.groups?.ext?.toLowerCase() ?? "wav";
  return `film-audio-${randomUUID().slice(0, 8)}.${ext}`;
}

/** 读音轨字节：本地产物走磁盘（只认产物根内），其余交给 `fetchToBuffer` 的远程口径。 */
async function readAudioBytes(ref: string): Promise<Buffer> {
  const disk = artifactDiskPath(ref);
  if (disk !== null) {
    return fs.readFile(disk);
  }
  return fetchToBuffer(ref);
}

/**
 * 落一条口型任务并返回 taskId。工作流不可执行 / 音频取不到时抛错——
 * 由 `startFilm` 的逐镜 catch 接住（失败只影响该镜，不阻断其余镜头）。
 */
export async function createLipSyncVideoTask(input: LipSyncVideoTaskInput): Promise<string> {
  const audioName = await uploadComfyImage(
    await readAudioBytes(input.audioRef),
    lipSyncAudioFileName(input.audioRef),
  );
  const workflow = substitutePlaceholders(input.template, {
    audio: audioName,
    image: input.imageName,
    negative: input.negative,
    prompt: input.prompt,
  });
  if (!isRecord(workflow) || Object.keys(workflow).length === 0) {
    throw new Error("口型工作流没有可执行内容（API 图为空）");
  }
  const params: Record<string, unknown> = {
    ...input.params,
    audioRef: input.audioRef,
    prompt: input.prompt,
    videoVia: "lipSync",
  };
  if (input.negative !== undefined && input.negative !== "") {
    params.negative = input.negative;
  }
  const task = await taskRepository.createQueued({
    claimedBy: resolveExecutorClaim(),
    execPayload: workflow,
    negativePrompt: input.negative ?? null,
    params,
    projectId: input.projectId ?? null,
    prompt: input.prompt,
    shotId: input.shotId ?? null,
    type: "video",
    userId: input.userId,
    workflowName: "口型同步工作流",
  });
  kickQueue();
  return task.id;
}
