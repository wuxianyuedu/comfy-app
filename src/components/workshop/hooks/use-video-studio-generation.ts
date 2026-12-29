"use client";
/* sequential-await: 视频生成按轮询 / 提交顺序取前一步结果，保持既有串行路径 */

import type { RefObject } from "react";
import { errorMessage, errorText } from "~/lib/error-message";
import { sleep } from "~/lib/with-timeout";
import {
  apiPollVideo,
  apiSubmitVideo,
  buildLibraryWorkflowInput,
  LOCAL_TASK_TIMEOUT_MS,
  prepareLocalInputImage,
  startLocalGenerate,
  withGenerationAttribution,
  observeTaskUntilSettled,
  type GenerateInput,
} from "~/lib/workshop/generation-client";
import { describeUnmatchedInputs } from "~/lib/workshop/workflow-encapsulation";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import type { Shot } from "~/lib/workshop/types";
import type { ModelSelection } from "../ModelCascadeSelect";
import { API_VIDEO_POLL_MAX_CONSECUTIVE_ERRORS } from "../VideoStudioShared";
import type { GenerateClipResult } from "../VideoStudioShared";
import { framesFor, videoPrompt } from "../video-studio-utils";

function videoModeOrDefault(mode: string): string {
  return mode === "" ? "T2V" : mode;
}

function videoNegative(shot: Shot): string | undefined {
  return shot.negativePrompt || undefined;
}

async function generateRemoteClip({
  candidate,
  fps,
  frames,
  modelSelection,
  patchShot,
  pollApiVideo,
  prompt,
  shot,
}: {
  candidate: { name: string; workflow?: { id: string } };
  fps: number;
  frames: number;
  modelSelection: ModelSelection;
  patchShot: (id: string, patch: Partial<Shot>) => void;
  pollApiVideo: (shotId: string, remoteTaskId: string) => Promise<GenerateClipResult>;
  prompt: string;
  shot: Shot;
}): Promise<GenerateClipResult> {
  /* 远端模型：按级联选中的模型 + 模式直连（适配器字段映射在
   * 服务端翻译）。 */
  const negative = videoNegative(shot);
  const submit = await apiSubmitVideo({
    prompt,
    ...(negative === undefined ? {} : { negative }),
    ...(shot.imageUrl === undefined ? {} : { image: shot.imageUrl }),
    frames,
    fps,
    model: candidate.name,
    mode: videoModeOrDefault(modelSelection.mode),
  });
  if (submit.url !== undefined && submit.url !== "") {
    patchShot(shot.id, { clipStatus: "done", clipUrl: submit.url });
    return { ok: true, newTaskId: submit.remoteTaskId ?? null, outputUrl: submit.url };
  }
  if (submit.remoteTaskId !== undefined && submit.remoteTaskId !== "") {
    return await pollApiVideo(shot.id, submit.remoteTaskId);
  }
  return { ok: false, newTaskId: null, outputUrl: null };
}

async function prepareVideoInputImage(shot: Shot): Promise<string | undefined> {
  if (shot.imageUrl === undefined || shot.imageUrl === "") {
    return undefined;
  }
  return await prepareLocalInputImage(shot.imageUrl);
}

function localWorkflowInputParams(
  shot: Shot,
  prompt: string,
  frames: number,
  inputImage: string | undefined,
) {
  /* 封装口径暴露 提示词 / 尺寸 / 首帧 / 时长，其余走工作流默认值。 */
  return {
    prompt,
    negativePrompt: videoNegative(shot),
    ...(inputImage !== undefined && inputImage !== "" ? { firstFrame: inputImage } : {}),
    ...(typeof shot.duration === "number" && shot.duration > 0 ? { duration: shot.duration } : {}),
    frames,
  };
}

function notifyUnmatchedInputs(
  unmatched: Parameters<typeof describeUnmatchedInputs>[0],
  onNotice: (message: string) => void,
): void {
  /* 没落到任何端口的口本次不生效（工作流用图内默认值）—— 静默就是
   * 「改了没反应」（规范 10 §10.3.1），走控制器提示条说清楚。 */
  const unmatchedWarning = describeUnmatchedInputs(unmatched);
  if (unmatchedWarning !== null && unmatchedWarning !== "") {
    onNotice(unmatchedWarning);
  }
}

export function useVideoStudioGeneration(args: {
  flushProgress: (key: string, value: number) => void;
  fps: number;
  modelSelection: ModelSelection;
  onNotice: (message: string) => void;
  patchShot: (id: string, patch: Partial<Shot>) => void;
  projectId: string;
  reportProgress: (key: string, value: number) => void;
  selectedCandidate: { name: string; workflow?: { id: string } } | null;
  setShotError: (id: string, message: string | undefined) => void;
  tabActiveRef: RefObject<boolean>;
}) {
  const {
    flushProgress,
    fps,
    modelSelection,
    onNotice,
    patchShot,
    projectId,
    reportProgress,
    selectedCandidate,
    setShotError,
    tabActiveRef,
  } = args;

  /** 等一个本地 ComfyUI 任务；SSE 流落定后 resolve。
   *
   * 安全阀走 `observeTaskUntilSettled` 的无响应看门狗：进展帧续期，
   * 连续 30 分钟静默才触发；触发时先查任务真值对账——其实已成功就采纳产物。 */
  async function runLocalTask(shotId: string, taskId: string): Promise<GenerateClipResult> {
    return new Promise<GenerateClipResult>((resolve) => {
      let outputUrl: string | null = null;
      observeTaskUntilSettled({
        taskId,
        timeoutMs: LOCAL_TASK_TIMEOUT_MS,
        onProgress: (p) => {
          reportProgress(shotId, p);
        },
        onOutput: (out) => {
          /* 只收视频产物：「排除图片」会把后到的 audio/other 产物
           * 覆盖进 clipUrl，进而污染成片合成的镜头素材。 */
          if (isWantedOutput("video", out)) {
            outputUrl = out.url;
            patchShot(shotId, { clipUrl: out.url });
          }
        },
        onSettled: (r) => {
          /* 落定即写终值：节流窗口会在边界上丢掉最后一次读数，
           * 进度条停在 97% 而任务已完成的现场就是这么来的。 */
          flushProgress(shotId, 100);
          patchShot(shotId, { clipStatus: r.ok ? "done" : "failed" });
          if (!r.ok) {
            setShotError(shotId, r.message ?? "视频生成失败");
          }
          resolve({ ok: r.ok, newTaskId: taskId, outputUrl });
        },
        onIdleTimeout: (snapshot) => {
          const out =
            snapshot?.status === "SUCCEEDED"
              ? (snapshot.outputs.find((o) => o.kind === "video") ?? snapshot.outputs[0])
              : undefined;
          if (out) {
            flushProgress(shotId, 100);
            patchShot(shotId, { clipStatus: "done", clipUrl: out.url });
            outputUrl = out.url;
            resolve({ ok: true, newTaskId: taskId, outputUrl });
            return;
          }
          {
            patchShot(shotId, { clipStatus: "failed" });
            setShotError(shotId, "任务超时（30 分钟无进展）");
          }
          resolve({ ok: outputUrl !== null, newTaskId: taskId, outputUrl });
        },
      });
    });
  }

  /** 轮询异步 API 视频任务直到 resolve 或超时（约 10 分钟）。 */
  async function pollApiVideo(shotId: string, remoteTaskId: string): Promise<GenerateClipResult> {
    const deadline = Date.now() + 10 * 60 * 1000;
    let consecutiveErrors = 0;
    while (Date.now() < deadline) {
      /* 页签隐藏时只等不问：本循环生成期每 3s 打一次服务端，
       * 页签切走后照发就是纯网络税。挂起等待、切回再继续问；任务真终态另有
       * SSE / 看门狗兜底，不因这条等待而丢。 */
      if (!tabActiveRef.current) {
        await sleep(1000);
        continue;
      }
      await sleep(3000);
      let r;
      try {
        r = await apiPollVideo(remoteTaskId);
        consecutiveErrors = 0;
      } catch (error) {
        /* 请求级失败 ≠ 任务失败：远端任务可能还在正常生成。连续 N 拍都失败才认输，
           中途任何一拍成功（含 pending）都把计数清掉。 */
        consecutiveErrors += 1;
        if (consecutiveErrors >= API_VIDEO_POLL_MAX_CONSECUTIVE_ERRORS) {
          patchShot(shotId, { clipStatus: "failed" });
          setShotError(shotId, errorText(error, `API 视频轮询连续失败 ${consecutiveErrors} 次`));
          return { ok: false, newTaskId: remoteTaskId, outputUrl: null };
        }
        continue;
      }
      if (r.url !== undefined && r.url !== "") {
        patchShot(shotId, { clipStatus: "done", clipUrl: r.url });
        return { ok: true, newTaskId: remoteTaskId, outputUrl: r.url };
      }
      if (!r.pending) {
        patchShot(shotId, { clipStatus: "failed" });
        setShotError(shotId, "API 视频任务已结束但未返回视频");
        return { ok: false, newTaskId: remoteTaskId, outputUrl: null };
      }
    }
    patchShot(shotId, { clipStatus: "failed" });
    setShotError(shotId, "API 视频任务轮询超时");
    return { ok: false, newTaskId: remoteTaskId, outputUrl: null };
  }

  async function generateClip(shot: Shot): Promise<GenerateClipResult> {
    const prompt = videoPrompt(shot);
    if (!prompt.trim()) {
      setShotError(shot.id, "提示词为空,请先回上一阶段补全镜头信息");
      return { ok: false, newTaskId: null, outputUrl: null };
    }
    /* 门禁放在入口：没选模型不带空 workflow id 去拉详情。 */
    if (selectedCandidate === null) {
      setShotError(shot.id, "请先选择视频模型（先选模式：文生视频 / 图生视频…，再选模型）");
      return { ok: false, newTaskId: null, outputUrl: null };
    }
    setShotError(shot.id, undefined);
    patchShot(shot.id, { clipStatus: "running" });
    const frames = framesFor(shot, fps);
    try {
      if (selectedCandidate.workflow === undefined) {
        return await generateRemoteClip({
          candidate: selectedCandidate,
          fps,
          frames,
          modelSelection,
          patchShot,
          pollApiVideo,
          prompt,
          shot,
        });
      }
      /* 本地模型 = 工作流库工作流（`wf::<id>`）：走本地 ComfyUI 链路。 */
      const localWorkflowId = selectedCandidate.workflow.id;
      // 生成出的图片 → ComfyUI 输入目录，好让 LoadImage 节点能用它。
      const inputImage = await prepareVideoInputImage(shot);
      const built = await buildLibraryWorkflowInput(
        localWorkflowId,
        localWorkflowInputParams(shot, prompt, frames, inputImage),
      );
      notifyUnmatchedInputs(built.unmatched, onNotice);
      const input: GenerateInput = built.input;

      const taskId = await startLocalGenerate(
        withGenerationAttribution(input, { projectId, shotId: shot.id }),
      );
      /* 任务 id 随草稿持久化：刷新 / 切页签后重挂载，控制器按它恢复失联任务
       * （与生图阶段的 taskId 同一机制）。 */
      patchShot(shot.id, { clipTaskId: taskId });
      return await runLocalTask(shot.id, taskId);
    } catch (error: unknown) {
      patchShot(shot.id, { clipStatus: "failed" });
      setShotError(shot.id, errorMessage(error, "视频生成失败"));
      return { ok: false, newTaskId: null, outputUrl: null };
    }
  }

  return { generateClip };
}
