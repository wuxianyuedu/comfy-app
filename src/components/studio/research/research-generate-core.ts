/**
 * 素材库单条生成的公共实现（规范 17 §17.2 第②层）：提示词拼装与「一格」的生成
 * 编排。批量、单条重试、横评（维度 C）三条链路都调它，不复制生成逻辑（硬规则 20）。
 * 本地工作流走 buildLibraryWorkflowInput → startLocalGenerate → observeLibraryImageTask，
 * 远端走 apiGenerateImage；尺寸参数走工坊已有的封装入参（见 research-size）。
 */
import { observeLibraryImageTask } from "~/components/studio/hooks/library-image-task";
import { researchLocalSize, researchRemoteSize } from "~/components/studio/research/research-size";
import { buildLibraryWorkflowInput, startLocalGenerate } from "~/lib/workshop/generation-client";
import { apiGenerateImage } from "~/lib/workshop/generation-api-client";

import type {
  ResearchLibraryConfig,
  ResearchResult,
} from "~/components/studio/research/research-library-types";
import type { ResearchPreset } from "~/components/studio/research/research-preset-types";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withPromptNote(base: string, note: string): string {
  const trimmed = note.trim();
  return trimmed === "" ? base : `${base}, ${trimmed}`;
}

export function composePrompt(base: string, note: string, suffix: string): string {
  return withPromptNote(withPromptNote(base, note), suffix);
}

/** 单条生成：本地走工作流任务观察，远端直接取图；错误由调用处收进那一格。 */
export async function generateOne<P extends ResearchPreset>(input: {
  config: ResearchLibraryConfig<P>;
  generationParams: Record<string, string>;
  generationSuffix: string;
  modelName: string;
  onDisposer: (taskId: string, dispose: () => void) => void;
  onPending: (taskId: string) => void;
  preset: P;
  promptNote: string;
  workflowId: string;
}): Promise<ResearchResult> {
  const {
    config,
    generationParams,
    generationSuffix,
    modelName,
    onDisposer,
    onPending,
    preset,
    promptNote,
    workflowId,
  } = input;
  const prompt = composePrompt(config.buildPrompt(preset), promptNote, generationSuffix);
  const negative = config.negative();
  if (workflowId !== "") {
    const size = researchLocalSize(generationParams);
    const built = await buildLibraryWorkflowInput(workflowId, {
      negativePrompt: negative,
      prompt,
      ...(size === undefined ? {} : { size }),
    });
    /* 结构化参数落库：库里扩展出来的参数（如序列帧的 frames / columns / fps / loop）
       此前只拼进了提示词后缀，任务行里没有痕迹。这里让库自己声明要并进入参的字段。 */
    const extra = config.taskParams?.(generationParams) ?? null;
    const taskId = await startLocalGenerate(
      extra === null ? built.input : { ...built.input, ...extra },
    );
    /* 先把 taskId 落到那一格，等待产物期间也能单条取消（与脸库 / 风格库同口径）。 */
    onPending(taskId);
    const url = await observeLibraryImageTask(taskId, onDisposer);
    return { generationParams, status: "done", taskId, url };
  }
  const url = await apiGenerateImage({
    mode: "T2I",
    model: modelName,
    negative,
    prompt,
    ...researchRemoteSize(generationParams),
  });
  return { generationParams, modelName, negativePrompt: negative, prompt, status: "done", url };
}
