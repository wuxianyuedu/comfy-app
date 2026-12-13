/**
 * `film-shot.ts` — 生成一个视频镜头的**单镜编排**（从 `orchestrator.ts` 拆出）。
 *
 * 首帧决策链（机位覆盖末帧 → 跨镜尾帧 → 定稿图 → 本地合成）与两条通道
 * （口型 API / 工作流库图生视频）都在这里；调用方只拿到 `{ taskId, via }`。
 */

import { TRPCError } from "@trpc/server";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { asRecord } from "~/lib/is-record";
import { NATIVE_SHOT_VIDEO_SIZE } from "~/lib/film/film-size";
import { toSizeSpec } from "~/lib/media/size-presets";
import { coveragePromptSuffix } from "~/lib/workshop/coverage";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import {
  lipSyncFallbackNotice,
  lipSyncWorkflowTemplate,
  shouldUseLipSyncChannel,
} from "~/server/workshop/comfyui";
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";

import { resolveFilmFirstFrame } from "./first-frame";
import { createLipSyncVideoTask } from "./lip-sync-task";
import { extractTailFrameUrl } from "./tail-frame";

// ── 生成一个视频镜头 ──────────────────────────────────────
// 视频这一跳没有内置模板（内置 img2video / txt2video 与 `__PROMPT__` token 替换已移除）：镜头 params
// 必须带**工作流库视频工作流 id**；没有首帧时用同一份 params 的**图类工作流 id** 本地合成一张再喂。
// 种子口径与 Agent 逐镜生图一致：每次自主出图带新随机 seed，且只经「种子」对外参数下发（落已连的
// seed / noise_seed 端口，未连则进 unmatched 用图内 seed），运行期绝不改写工作流节点。
export async function generateVideoShot(
  userId: string,
  shot: { negative?: string | null; params?: unknown; prompt: string },
  refs: { projectId?: string | null; shotId?: string | null } = {},
): Promise<{ lipSyncFallback?: string; taskId: string; via: "lipSync" | "i2v" }> {
  // params 是外来 JSON：当成宽松对象读，非对象按空对象处理（各字段仍逐字段 typeof 校验）。
  const params: Record<string, unknown> = asRecord(shot.params ?? {}) ?? {};

  const videoWorkflowId = typeof params.videoWorkflowId === "string" ? params.videoWorkflowId : "";
  /* 口型判据在入口算一次（ISSUE #6262）：只有确定既不接口型、又没有视频工作流时才
   * 报缺工作流——先合成首帧再发现没工作流会白烧一次出图。 */
  const audioPath = typeof params.audioPath === "string" ? params.audioPath : "";
  const lipSyncTemplate = lipSyncWorkflowTemplate();
  const lipSyncFallback = lipSyncFallbackNotice({
    hasAudio: audioPath !== "",
    hasLipSyncWorkflow: lipSyncTemplate !== null,
  });
  const useLipSync = shouldUseLipSyncChannel({
    hasAudio: audioPath !== "",
    hasLipSyncWorkflow: lipSyncTemplate !== null,
  });
  if (!useLipSync && !videoWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
  }

  const size = toSizeSpec(params.size ?? NATIVE_SHOT_VIDEO_SIZE);

  // inputImage 为 "" 等 falsy 值时仍需走下方合成首帧分支：外来值不是字符串时
  // 也按「没有首帧」回落（既有默认分支），不把脏值原样喂给工作流。
  const rawInputImage = params.inputImage ?? params.firstFrame;
  let inputImage: string = typeof rawInputImage === "string" ? rawInputImage : "";
  /* 工坊定稿的分镜图是 `/api/generated/...` 产物地址（ISSUE #5141）：ComfyUI 的
   * LoadImage 只认 input 目录里的文件名，先落盘读字节再上传，换成上传后的名字。 */
  /* 跨镜接力优先于定稿图（ISSUE #5212）：上一镜片段的尾帧作本镜首帧；
   * 抽帧失败回落定稿图，不阻断生成。 */
  /* 机位覆盖（ISSUE #5297）：基础动作片段优先——从它抽末帧当覆盖镜的视觉锚点，
   * 让同一动作在不同机位有同一姿态起点；抽帧失败回落普通尾帧/定稿图。 */
  const coverageFrom = typeof params.coverageFrom === "string" ? params.coverageFrom : "";
  const relayFrom =
    coverageFrom === ""
      ? typeof params.tailFrameFrom === "string"
        ? params.tailFrameFrom
        : ""
      : coverageFrom;
  if (relayFrom !== "") {
    const tail = await extractTailFrameUrl(relayFrom);
    if (tail !== null) {
      inputImage = tail;
    }
  }
  if (inputImage !== "") {
    inputImage = await resolveFilmFirstFrame(inputImage);
  }

  if (!inputImage) {
    const imageWorkflowId =
      typeof params.imageWorkflowId === "string" ? params.imageWorkflowId : "";
    if (!imageWorkflowId) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "镜头缺少首帧，且没有配置「工作流库图类工作流 id」可用于合成首帧",
      });
    }
    inputImage = await synthesizeFirstFrame({
      userId,
      workflowId: imageWorkflowId,
      prompt: shot.prompt,
      negative: shot.negative ?? undefined,
      size,
      seed: randomSeed(),
    });
  }

  const frames = typeof params.frames === "number" ? params.frames : 81;
  const fps = typeof params.fps === "number" && params.fps > 0 ? params.fps : 16;
  const duration = typeof params.duration === "number" ? params.duration : frames / fps;
  /* 覆盖镜把机位约束接在镜头提示词之后：保留基础动作的站位/方向/服装。 */
  const effectivePrompt =
    coverageFrom === ""
      ? shot.prompt
      : `${shot.prompt}, ${coveragePromptSuffix(params.coveragePreset)}`;
  /* 口型通道（ISSUE #6262）：有对白音轨 + 配了口型工作流时，落一条 API 口型任务；
   * 缺任一项回落工作流库图生视频，并把回落读数交给调用方落日志 / params。 */
  if (useLipSync) {
    const taskId = await createLipSyncVideoTask({
      audioRef: audioPath,
      imageName: inputImage,
      negative: shot.negative ?? undefined,
      params: { duration, fps, frames, size },
      projectId: refs.projectId,
      prompt: effectivePrompt,
      shotId: refs.shotId,
      template: lipSyncTemplate,
      userId,
    });
    return { taskId, via: "lipSync" };
  }

  if (!videoWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
  }
  const { taskId } = await createWorkflowRunTask({
    userId,
    workflowId: videoWorkflowId,
    values: {
      prompt: effectivePrompt,
      ...(shot.negative !== null && shot.negative !== "" ? { negativePrompt: shot.negative } : {}),
      firstFrame: inputImage,
      frames,
      /* 秒制时长口拿秒、帧制口拿帧（ISSUE #5139）；两种单位都随载荷下发，
       * 由端口按自己的落点挑，不再把 49 帧当 49 秒。 */
      duration,
      size,
      seed: randomSeed(),
    },
  });

  const result: { lipSyncFallback?: string; taskId: string; via: "lipSync" | "i2v" } = {
    taskId,
    via: "i2v",
  };
  if (lipSyncFallback !== null) {
    result.lipSyncFallback = lipSyncFallback;
  }
  return result;
}
