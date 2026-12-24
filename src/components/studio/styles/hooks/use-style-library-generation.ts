"use client";

// 风格库 · 生图编排（`useStyleLibrary` 的拆件）：
// 本地工作流走 `buildLibraryWorkflowInput` → `startLocalGenerate` →
// `observeLibraryImageTask`，远端模型走 `apiGenerateImage`；模型候选由
// `useModelCatalog("image", "T2I")` 收窄（只给支持文生图的）。
// 多画风对比与单条重试共用同一个单条任务体，避免两条生成路径的状态口径漂移。

import { useCallback, useEffect, useRef, useState } from "react";

import {
  observeLibraryImageTask,
  LibraryTaskCancelledError,
} from "~/components/studio/hooks/library-image-task";
import { rememberPresetThumb } from "~/components/studio/research/research-preset-thumbs";
import { researchLocalSize, researchRemoteSize } from "~/components/studio/research/research-size";
import { useResearchSizeMemory } from "~/components/studio/research/use-research-size-memory";
import type { ModelSelection } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import { workflowIdFromCandidateValue } from "~/components/workshop/model-test-config";
import { runAsyncAction } from "~/lib/async/async-action";
import { runWithConcurrency } from "~/lib/async/async-pool";
import { cancelTask } from "~/lib/task-cancel-client";
import { apiGenerateImage } from "~/lib/workshop/generation-api-client";
import {
  buildLibraryWorkflowInput,
  startLocalGenerate,
  WORKSHOP_BATCH_CONCURRENCY,
} from "~/lib/workshop/generation-client";

import { applyStyleTemplate, composeNegativePrompt } from "../style-presets";
import type { StyleItem, StyleResult } from "./use-style-library-parts";
import { doneMeta } from "./use-style-library-parts";

/** 基础负向底线（与 prompt-builder 的负向基底同词表，不另立一套）。 */
const BASE_NEGATIVE = "ugly, deformed, bad anatomy, blurry, low quality, watermark, text";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 跑一条画风的生成：远端直接取图，本地工作流走启动 + 观察；取消与失败互不覆盖。 */
async function runStyleJob({
  cancelled,
  candidateName,
  disposers,
  generationParams,
  patchResult,
  preview,
  style,
  workflowId,
}: {
  cancelled: Set<string>;
  candidateName: string;
  disposers: Map<string, () => void>;
  generationParams: Record<string, string>;
  patchResult: (slug: string, next: StyleResult) => void;
  preview: string;
  style: StyleItem;
  workflowId: string;
}): Promise<void> {
  try {
    const prompt = applyStyleTemplate(preview, style.promptTemplate);
    const negative = composeNegativePrompt(BASE_NEGATIVE, style.negativePrompt);
    let url: string;
    let taskId: string | undefined;
    if (workflowId === "") {
      url = await apiGenerateImage({
        mode: "T2I",
        model: candidateName,
        negative,
        prompt,
        ...researchRemoteSize(generationParams),
      });
    } else {
      const size = researchLocalSize(generationParams);
      const built = await buildLibraryWorkflowInput(workflowId, {
        negativePrompt: negative,
        prompt,
        ...(size === undefined ? {} : { size }),
      });
      taskId = await startLocalGenerate(built.input);
      if (cancelled.has(style.slug)) {
        return;
      }
      patchResult(style.slug, { status: "pending", taskId });
      url = await observeLibraryImageTask(taskId, (id, dispose) => {
        disposers.set(id, dispose);
      });
    }
    if (cancelled.has(style.slug)) {
      return;
    }
    patchResult(style.slug, {
      ...doneMeta(taskId, generationParams, candidateName, negative, prompt),
      url,
    });
    rememberPresetThumb("styles", style.slug, url);
  } catch (error) {
    if (cancelled.has(style.slug) || error instanceof LibraryTaskCancelledError) {
      return;
    }
    patchResult(style.slug, { error: errorMessage(error), status: "failed" });
  }
}

export function useStyleLibraryGeneration({
  preview,
  selection,
  styles,
}: {
  preview: string;
  selection: { selected: Array<string> };
  styles: Array<StyleItem>;
}) {
  const [modelSelection, setModelSelection] = useState<ModelSelection>({ mode: "T2I", model: "" });
  /* 尺寸记忆（维度 B）：五库共用同一份逻辑；"styles" 同时是记忆与缩略图的分库键。 */
  const { generationParams, setGenerationParam } = useResearchSizeMemory("styles");
  const [results, setResults] = useState<Record<string, StyleResult>>({});
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  /** 退订口按 taskId 登记，单条取消只需退订对应那一条 SSE。 */
  const disposers = useRef<Map<string, () => void>>(new Map());
  /** 已发起取消的画风：在途观察即便回报失败也不许把「已取消」改写掉。 */
  const cancelled = useRef<Set<string>>(new Set());

  const catalog = useModelCatalog("image", "T2I");

  /* 卸载时退订仍挂着的 SSE（有界：只收这一页起的观察器）。 */
  useEffect(
    () => () => {
      for (const dispose of disposers.current.values()) {
        dispose();
      }
      disposers.current.clear();
    },
    [],
  );

  const patchResult = useCallback((slug: string, next: StyleResult) => {
    setResults((prev) => ({ ...prev, [slug]: next }));
  }, []);

  /** 生成多画风对比：每格独立失败，不影响其他画风；有界并发沿用工坊档位。 */
  const generate = useCallback(async (): Promise<void> => {
    if (preview.trim() === "") {
      setNotice("先写提示词，或选一个角色 / 场景");
      return;
    }
    const selected = new Set(selection.selected);
    const chosen = styles.filter((style) => selected.has(style.slug));
    if (chosen.length === 0) {
      setNotice("先勾选至少一个画风");
      return;
    }
    const candidate = catalog.resolveCandidate(modelSelection.model);
    if (candidate === null) {
      setNotice("先选一个支持文生图（T2I）的模型");
      return;
    }
    setNotice("");
    setGenerating(true);
    cancelled.current.clear();
    for (const dispose of disposers.current.values()) {
      dispose();
    }
    disposers.current.clear();
    const workflowId = workflowIdFromCandidateValue(modelSelection.model);
    const nextResults: Record<string, StyleResult> = {};
    for (const style of chosen) {
      nextResults[style.slug] = { status: "pending" };
    }
    setResults(nextResults);
    try {
      await runWithConcurrency(chosen, WORKSHOP_BATCH_CONCURRENCY, async (style) => {
        await runStyleJob({
          candidateName: candidate.name,
          cancelled: cancelled.current,
          disposers: disposers.current,
          generationParams,
          patchResult,
          preview,
          style,
          workflowId,
        });
      });
    } catch (error) {
      /* catch-ignore: 失败原因已通过 setNotice 展示给用户，不重抛 */
      setNotice(errorMessage(error));
    } finally {
      setGenerating(false);
    }
  }, [catalog, generationParams, modelSelection.model, patchResult, preview, selection, styles]);

  /** 只重跑一条画风（失败卡上的「按同配方重试」）：不碰其它格结果。 */
  const retryOne = useCallback(
    async (slug: string): Promise<void> => {
      if (generating) {
        return;
      }
      const style = styles.find((item) => item.slug === slug);
      if (style === undefined) {
        return;
      }
      if (preview.trim() === "") {
        setNotice("先写提示词，或选一个角色 / 场景");
        return;
      }
      const candidate = catalog.resolveCandidate(modelSelection.model);
      if (candidate === null) {
        setNotice("先选一个支持文生图（T2I）的模型");
        return;
      }
      const workflowId = workflowIdFromCandidateValue(modelSelection.model);
      cancelled.current.delete(slug);
      setNotice("");
      setGenerating(true);
      patchResult(slug, { status: "pending" });
      try {
        await runStyleJob({
          candidateName: candidate.name,
          cancelled: cancelled.current,
          disposers: disposers.current,
          generationParams,
          patchResult,
          preview,
          style,
          workflowId,
        });
      } finally {
        setGenerating(false);
      }
    },
    [catalog, generating, generationParams, modelSelection.model, patchResult, preview, styles],
  );

  /** 单条取消：只对本地工作流通道生效（远端通道没有 task 行）。 */
  const cancelOne = useCallback(
    async (slug: string): Promise<void> => {
      const current = results[slug];
      if (current?.status !== "pending" || current.taskId === undefined || current.taskId === "") {
        return;
      }
      const taskId = current.taskId;
      const name = styles.find((style) => style.slug === slug)?.name ?? slug;
      cancelled.current.add(slug);
      patchResult(slug, { status: "cancelling", taskId });
      const outcome = await runAsyncAction(() => cancelTask(taskId), {
        report: (kind, detail) => {
          if (kind === "err") {
            setNotice(detail);
          }
        },
        failureText: `取消「${name}」失败，请稍后重试`,
        successText: `已取消「${name}」的生成`,
      });
      if (outcome.ok) {
        disposers.current.get(taskId)?.();
        disposers.current.delete(taskId);
        patchResult(slug, { status: "cancelled", taskId });
        return;
      }
      cancelled.current.delete(slug);
      patchResult(slug, { status: "pending", taskId });
    },
    [patchResult, results, styles],
  );

  return {
    cancelOne,
    catalog,
    generate,
    generating,
    generationParams,
    modelSelection,
    notice,
    results,
    retryOne,
    setModelSelection,
    setGenerationParam,
  };
}
