"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

/**
 * 风格库的逻辑层（规范 17 §17.2 ②）：取数 / 画风新建 / 生图编排都在这里，
 * 视图组件只收 props。生图不新造链路：本地工作流走 `buildLibraryWorkflowInput`
 * → `startLocalGenerate` → `observeTaskUntilSettled`，远端模型走 `apiGenerateImage`；
 * 模型候选由 `useModelCatalog("image", "T2I")` 收窄（只给支持文生图的）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useDebouncedLoader } from "~/components/ui/use-debounced-loader";
import {
  copyFailureText,
  useCopyFeedback,
  type CopyController,
} from "~/components/ui/use-copy-feedback";

import { vanillaApi } from "~/trpc/vanilla";
import {
  buildLibraryWorkflowInput,
  startLocalGenerate,
  WORKSHOP_BATCH_CONCURRENCY,
} from "~/lib/workshop/generation-client";
import { apiGenerateImage } from "~/lib/workshop/generation-api-client";
import { runAsyncAction } from "~/lib/async-action";
import { runWithConcurrency } from "~/lib/async-pool";
import { isRecord } from "~/lib/is-record";
import { cancelTask } from "~/lib/task-cancel-client";

import {
  LibraryTaskCancelledError,
  observeLibraryImageTask,
} from "~/components/studio/hooks/library-image-task";
import { useLibrarySelection } from "~/components/studio/hooks/use-library-selection";
import { researchLocalSize, researchRemoteSize } from "~/components/studio/research/research-size";
import { rememberPresetThumb } from "~/components/studio/research/research-preset-thumbs";
import { useResearchSizeMemory } from "~/components/studio/research/use-research-size-memory";
import type { ModelSelection } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import { workflowIdFromCandidateValue } from "~/components/workshop/model-test-config";

import {
  ANIME_CHARACTER_PRESETS,
  applyStyleTemplate,
  composeBasePrompt,
  composeNegativePrompt,
  findPreset,
  SCENE_PRESETS,
} from "../style-presets";
import { deriveStyleSlug, type StyleDirection, type StylePurpose } from "../style-draft";

/** 一条可用画风（skill 行的 UI 视图；tags 从 JSON 字符串解回）。 */
export type StyleItem = {
  description: string;
  name: string;
  negativePrompt?: string;
  promptTemplate: string;
  slug: string;
  tags: Array<string>;
};

/** 一格对比结果。taskId 只在本地工作流通道产生，远端通道没有可取消的任务行；
 *  远端通道把 url / 提示词 / 模型名留在结果里，供「加入资产库」复用（#5114）。 */
export type StyleResult = {
  error?: string;
  /** 生成本次结果时的结构化参数快照（结果卡配方行读它）。 */
  generationParams?: Record<string, string>;
  modelName?: string;
  negativePrompt?: string;
  prompt?: string;
  status: "pending" | "cancelling" | "cancelled" | "done" | "failed";
  taskId?: string;
  url?: string;
};

/** 成品行的元数据：本地带 taskId，远端带模型 / 提示词 / 参数快照（结果卡配方行读它）。 */
function doneMeta(
  taskId: string | undefined,
  generationParams: Record<string, string>,
  modelName: string,
  negativePrompt: string,
  prompt: string,
): Omit<StyleResult, "url"> {
  return taskId === undefined
    ? { generationParams, modelName, negativePrompt, prompt, status: "done" }
    : { status: "done", taskId };
}

/** 新建画风表单的字段（标识不在这里：由用途与名称派生，见 style-draft）。 */
export type NewStyleDraft = {
  description: string;
  direction: StyleDirection;
  name: string;
  negativePrompt: string;
  promptTemplate: string;
  purpose: StylePurpose;
  tags: string;
};

const EMPTY_DRAFT: NewStyleDraft = {
  description: "",
  direction: "anime",
  name: "",
  negativePrompt: "",
  promptTemplate: "",
  purpose: "character",
  tags: "",
};

/** 基础负向底线（与 prompt-builder 的负向基底同词表，不另立一套）。 */
const BASE_NEGATIVE = "ugly, deformed, bad anatomy, blurry, low quality, watermark, text";

/** skill.list 的返回是 `{...record, tags: unknown}`；按 record 逐字段收窄，畸形行跳过。 */
function parseStyles(raw: unknown): Array<StyleItem> {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }
    const { description, name, negativePrompt, promptTemplate, slug, tags } = item;
    if (
      typeof description !== "string" ||
      typeof name !== "string" ||
      typeof promptTemplate !== "string" ||
      typeof slug !== "string"
    ) {
      return [];
    }
    const parsedTags = Array.isArray(tags)
      ? tags.filter((tag): tag is string => typeof tag === "string")
      : [];
    return [
      {
        description,
        name,
        promptTemplate,
        slug,
        tags: parsedTags,
        ...(typeof negativePrompt === "string" && negativePrompt !== "" ? { negativePrompt } : {}),
      },
    ];
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useStyleLibrary() {
  const [search, setSearch] = useState("");
  const [styles, setStyles] = useState<Array<StyleItem>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  /** 读取失败后的重试票据（#5932）：并入 `useDebouncedLoader` 的 deps，
   *  用当前搜索词重开一轮，不另写一套加载实现。 */
  const [reloadNonce, setReloadNonce] = useState(0);
  const selection = useLibrarySelection<string>();
  const [userPrompt, setUserPrompt] = useState("");
  const [characterId, setCharacterId] = useState<string>("silver-mage");
  const [sceneId, setSceneId] = useState<string>("sakura-tree");
  const [modelSelection, setModelSelection] = useState<ModelSelection>({ mode: "T2I", model: "" });
  /* 尺寸记忆（维度 B）：五库共用同一份逻辑（硬规则 20）；"styles" 同时是记忆与缩略图的分库键。 */
  const { generationParams, setGenerationParam } = useResearchSizeMemory("styles");
  const [results, setResults] = useState<Record<string, StyleResult>>({});
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  const [draftOpen, setDraftOpen] = useState(false);
  const [draft, setDraft] = useState<NewStyleDraft>(EMPTY_DRAFT);
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  /** 退订口按 taskId 登记，单条取消只需退订对应那一条 SSE。 */
  const disposers = useRef<Map<string, () => void>>(new Map());
  /** 已发起取消的画风：在途观察即便回报失败也不许把「已取消」改写掉。 */
  const cancelled = useRef<Set<string>>(new Set());

  const catalog = useModelCatalog("image", "T2I");

  /** 画风列表随搜索词刷新；防抖 + 旧轮次作废走加载型防抖唯一出口（规范 16 §16.2.4.78）。 */
  useDebouncedLoader({
    value: search,
    delayMs: 120,
    depsKey: String(reloadNonce),
    load: (q, commit) => {
      void (async () => {
        setLoading(true);
        try {
          const data = await vanillaApi.skill.list.query({ category: "style", q: q.trim() });
          commit(() => {
            setStyles(parseStyles(data.skills));
            setLoadError("");
          });
        } catch {
          commit(() => {
            setLoadError("画风列表读取失败");
          });
        } finally {
          commit(() => {
            setLoading(false);
          });
        }
      })();
    },
  });

  const reload = useCallback(() => {
    setReloadNonce((nonce) => nonce + 1);
  }, []);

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

  const preview = useMemo(
    () =>
      composeBasePrompt({
        character: findPreset(ANIME_CHARACTER_PRESETS, characterId)?.description,
        scene: findPreset(SCENE_PRESETS, sceneId)?.description,
        userPrompt,
      }),
    [characterId, sceneId, userPrompt],
  );

  const patchResult = useCallback((slug: string, next: StyleResult) => {
    setResults((prev) => ({ ...prev, [slug]: next }));
  }, []);

  const toggleStyle = selection.toggle;
  const clearAll = selection.clear;
  const selectAll = useCallback(() => {
    selection.selectAll(styles.map((style) => style.slug));
  }, [selection, styles]);

  const createStyle = useCallback(async (): Promise<boolean> => {
    const name = draft.name.trim();
    const promptTemplate = draft.promptTemplate.trim();
    if (name === "" || promptTemplate === "") {
      setCreateError("名字与画风提示词描述都要填");
      return false;
    }
    /* 标识是系统的内部键：由用途与名称派生，用户不再手填（#6107）；
     * 正则校验仍留在系统侧，派生器保证形状但这里不信任调用方。 */
    const slug = deriveStyleSlug(draft.purpose, name);
    if (!/^[a-z0-9-]+$/.test(slug)) {
      setCreateError("标识只允许小写字母、数字与连字符");
      return false;
    }
    setCreating(true);
    setCreateError("");
    try {
      await vanillaApi.skill.create.mutate({
        category: "style",
        description: draft.description.trim() || name,
        icon: "sparkles",
        name,
        negativePrompt: draft.negativePrompt.trim() || undefined,
        promptTemplate,
        slug,
        tags: draft.tags
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter((tag) => tag !== ""),
      });
      setDraft(EMPTY_DRAFT);
      setDraftOpen(false);
      setSearch("");
      selection.add(slug);
      return true;
    } catch (error) {
      setCreateError(errorMessage(error));
      return false;
    } finally {
      setCreating(false);
    }
  }, [draft, selection]);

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
        try {
          const prompt = applyStyleTemplate(preview, style.promptTemplate);
          const negative = composeNegativePrompt(BASE_NEGATIVE, style.negativePrompt);
          let url: string;
          let taskId: string | undefined;
          if (workflowId === "") {
            url = await apiGenerateImage({
              mode: "T2I",
              model: candidate.name,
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
            if (cancelled.current.has(style.slug)) {
              return;
            }
            patchResult(style.slug, { status: "pending", taskId });
            url = await observeLibraryImageTask(taskId, (id, dispose) => {
              disposers.current.set(id, dispose);
            });
          }
          if (cancelled.current.has(style.slug)) {
            return;
          }
          patchResult(style.slug, {
            ...doneMeta(taskId, generationParams, candidate.name, negative, prompt),
            url,
          });
          rememberPresetThumb("styles", style.slug, url);
        } catch (error) {
          if (cancelled.current.has(style.slug) || error instanceof LibraryTaskCancelledError) {
            return;
          }
          patchResult(style.slug, { error: errorMessage(error), status: "failed" });
        }
      });
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setGenerating(false);
    }
  }, [catalog, generationParams, modelSelection.model, patchResult, preview, selection, styles]);

  /* 拼好的基础提示词是本屏主角，也常被拿去别处用 ⇒ 给复制出口（#6109）。
     成败反馈走行内一句：成功不冒充错误色，失败说清可复制物在哪。 */
  const [copyFeedback, setCopyFeedback] = useState("");
  const copyPreview: CopyController = useCopyFeedback({
    onFailure: () => {
      setCopyFeedback(copyFailureText("提示词"));
    },
    onSuccess: () => {
      setCopyFeedback("已复制提示词");
    },
  });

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
      const prompt = applyStyleTemplate(preview, style.promptTemplate);
      const negative = composeNegativePrompt(BASE_NEGATIVE, style.negativePrompt);
      const workflowId = workflowIdFromCandidateValue(modelSelection.model);
      cancelled.current.delete(slug);
      setNotice("");
      setGenerating(true);
      patchResult(slug, { status: "pending" });
      try {
        let url: string;
        let taskId: string | undefined;
        if (workflowId === "") {
          url = await apiGenerateImage({
            mode: "T2I",
            model: candidate.name,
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
          if (cancelled.current.has(slug)) {
            return;
          }
          patchResult(slug, { status: "pending", taskId });
          url = await observeLibraryImageTask(taskId, (id, dispose) => {
            disposers.current.set(id, dispose);
          });
        }
        if (cancelled.current.has(slug)) {
          return;
        }
        patchResult(slug, {
          ...doneMeta(taskId, generationParams, candidate.name, negative, prompt),
          url,
        });
        rememberPresetThumb("styles", slug, url);
      } catch (error) {
        if (!cancelled.current.has(slug) && !(error instanceof LibraryTaskCancelledError)) {
          patchResult(slug, { error: errorMessage(error), status: "failed" });
        }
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
    characterId,
    clearAll,
    copyFeedback,
    copyPreview,
    createError,
    createStyle,
    creating,
    draft,
    draftOpen,
    generate,
    generating,
    generationParams,
    loadError,
    loading,
    modelSelection,
    notice,
    preview,
    reload,
    results,
    retryOne,
    sceneId,
    search,
    selectAll,
    selectedSlugs: selection.selected,
    setCharacterId,
    setDraft,
    setDraftOpen,
    setGenerationParam,
    setModelSelection,
    setSceneId,
    setSearch,
    setUserPrompt,
    styles,
    toggleStyle,
    userPrompt,
  };
}
