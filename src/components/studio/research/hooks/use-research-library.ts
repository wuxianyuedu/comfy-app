"use client";

/**
 * 调研页（脸库 / 风格库 / 服饰库 / 装饰库）共用的生成逻辑层（规范 17 §17.2 ②）。
 *
 * 四页的差异只有「预设列表 + 提示词拼法 + 提示文案」，全部经 `config` 注入；
 * 本地工作流与远端 API 两条通道、有界并发、单条取消与退订、远端入库元数据的
 * 保留都只在这里实现一次（规范 12 §12.12 / 硬规则 20：不复制孪生对）。
 * 传输层仍是既有出口：generation-client / generation-api-client / task-cancel-client。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  LibraryTaskCancelledError,
  observeLibraryImageTask,
} from "~/components/studio/hooks/library-image-task";
import { useLibrarySelection } from "~/components/studio/hooks/use-library-selection";
import { researchLocalSize, researchRemoteSize } from "~/components/studio/research/research-size";
import { rememberPresetThumb } from "~/components/studio/research/research-preset-thumbs";
import { useResearchSizeMemory } from "~/components/studio/research/use-research-size-memory";
import { searchResearchPresets } from "~/components/studio/research/research-prompt";
import type { ResearchPreset } from "~/components/studio/research/research-preset-types";
import type { ModelSelection } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import { workflowIdFromCandidateValue } from "~/components/workshop/model-test-config";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { runAsyncAction } from "~/lib/async-action";
import { runWithConcurrency } from "~/lib/async-pool";
import { cancelTask } from "~/lib/task-cancel-client";
import {
  buildLibraryWorkflowInput,
  startLocalGenerate,
  WORKSHOP_BATCH_CONCURRENCY,
  type GenerateInput,
} from "~/lib/workshop/generation-client";
import { apiGenerateImage } from "~/lib/workshop/generation-api-client";

/** 一格生成结果；本地通道带 taskId，远端通道带入库所需的提示词 / 模型名（#5114）。 */
export type ResearchResult = {
  error?: string;
  /** 生成本次结果时使用的结构化参数快照（序列帧等扩展用）。 */
  generationParams?: Record<string, string>;
  modelName?: string;
  negativePrompt?: string;
  prompt?: string;
  status: "pending" | "cancelling" | "cancelled" | "done" | "failed";
  taskId?: string;
  url?: string;
};

export type ResearchLibraryConfig<P extends ResearchPreset> = {
  /** 一条预设 → 可直接送 T2I 的正向词。 */
  buildPrompt: (preset: P) => string;
  /** 勾选为空时的提示文案。 */
  emptyHint: string;
  /** 结构化生成参数 → 附加到每条提示词的约束（序列帧等扩展用）。 */
  generationSuffix?: (params: Readonly<Record<string, string>>) => string;
  /** 库标识：尺寸记忆与「最近结果缩略图」都按它分库存取（本机持久化）；
   *  缺省 = 两项记忆增强都不启用（生成链路不受影响）。 */
  libraryKey?: string;
  /** 负向词（全库统一口径，由各页出口传入）。 */
  negative: () => string;
  /** 本页全部预设（顺序即界面顺序）。 */
  presets: ReadonlyArray<P>;
  /** 结构化生成参数 → 要并进生成入参的字段（ISSUE #6619）。缺省不写；`null` = 本次无需落库。 */
  taskParams?: (params: Readonly<Record<string, string>>) => Partial<GenerateInput> | null;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 单条生成：本地走工作流任务观察，远端直接取图；错误由调用处收进那一格。 */
function withPromptNote(base: string, note: string): string {
  const trimmed = note.trim();
  return trimmed === "" ? base : `${base}, ${trimmed}`;
}

function composePrompt(base: string, note: string, suffix: string): string {
  return withPromptNote(withPromptNote(base, note), suffix);
}

async function generateOne<P extends ResearchPreset>(input: {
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
    /* 结构化参数落库（ISSUE #6613）：库里扩展出来的参数（如序列帧的
     * frames / columns / fps / loop）此前只拼进了提示词后缀，任务行里没有痕迹，
     * 于是历史 / 资产库只知道「一张图」。这里让库自己声明要并进**入参**的字段。 */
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

/** 视图只依赖这一组状态与动作；各页传进来的 controller 是它的实现。 */
export type ResearchLibraryController<P extends ResearchPreset> = {
  /** 整批级失败（与校验提示分开一档；#6113）。 */
  batchError: string;
  cancelOne: (id: string) => Promise<void>;
  clearAll: () => void;
  copy: (text: string) => void;
  filtered: ReadonlyArray<P>;
  generate: () => Promise<void>;
  generating: boolean;
  /** 结构化生成参数；仅使用扩展控件的库提供。 */
  generationParams?: Readonly<Record<string, string>>;
  modelSelection: ModelSelection;
  notice: string;
  prompt: string;
  /** 用户补充词（镜头 / 材质 / 节奏等）；既有库不传时保持空串。 */
  promptNote?: string;
  query: string;
  results: Record<string, ResearchResult>;
  /** 只重跑一条（失败卡上的「按同配方重试」）；旧库未接时视图回落 `generate`。 */
  retryOne?: (id: string) => Promise<void>;
  selectAll: () => void;
  selectedIds: ReadonlyArray<string>;
  selectedPresets: ReadonlyArray<P>;
  /** 只选当前可见的一组（分类筛选后用）；缺省时调用方回落到 `selectAll`。 */
  selectVisible?: (ids: ReadonlyArray<string>) => void;
  /** 设置结构化生成参数；仅使用扩展控件的库提供。 */
  setGenerationParam?: (key: string, value: string) => void;
  setModelSelection: (selection: ModelSelection) => void;
  setPromptNote?: (value: string) => void;
  setQuery: (query: string) => void;
  togglePreset: (id: string) => void;
};

export function useResearchLibrary<P extends ResearchPreset>(config: ResearchLibraryConfig<P>) {
  const [query, setQuery] = useState("");
  const first = config.presets[0];
  const selection = useLibrarySelection<string>(first === undefined ? [] : [first.id]);
  const [modelSelection, setModelSelection] = useState<ModelSelection>({ mode: "T2I", model: "" });
  const [promptNote, setPromptNote] = useState("");
  /* 尺寸记忆（维度 B）：默认值起、挂载后恢复本机记住的两键、写侧落盘 —— 三条
     生成 hook 共用这一份逻辑（硬规则 20），记忆键缺省时静默降级为不记忆。 */
  const { generationParams, setGenerationParam } = useResearchSizeMemory(config.libraryKey);
  const [results, setResults] = useState<Record<string, ResearchResult>>({});
  const [batchError, setBatchError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  /** SSE 退订口按 taskId 登记；已取消的 preset 即便在途回报失败也不改写状态。 */
  const disposers = useRef<Map<string, () => void>>(new Map());
  const cancelled = useRef<Set<string>>(new Set());

  const generationSuffix = config.generationSuffix?.(generationParams) ?? "";
  const catalog = useModelCatalog("image", "T2I");
  const filtered = useMemo(
    () => searchResearchPresets(query, config.presets),
    [config.presets, query],
  );
  const selectedPresets = useMemo(() => {
    const selected = new Set(selection.selected);
    return config.presets.filter((preset) => selected.has(preset.id));
  }, [config.presets, selection.selected]);
  const prompt = useMemo(
    () =>
      selectedPresets
        .map((preset) => composePrompt(config.buildPrompt(preset), promptNote, generationSuffix))
        .join("\n"),
    [config, generationSuffix, promptNote, selectedPresets],
  );
  const copy = useCopyFeedback();

  useEffect(
    () => () => {
      for (const dispose of disposers.current.values()) {
        dispose();
      }
      disposers.current.clear();
    },
    [],
  );

  const patchResult = useCallback((id: string, next: ResearchResult) => {
    setResults((prev) => ({ ...prev, [id]: next }));
  }, []);

  const togglePreset = selection.toggle;
  const clearAll = selection.clear;
  const selectAll = useCallback(() => {
    selection.selectAll(config.presets.map((preset) => preset.id));
  }, [config.presets, selection]);

  /** 批量生成：勾选的预设各出一张，一格失败不拖累其余。 */
  const generate = useCallback(async (): Promise<void> => {
    const chosen = selectedPresets;
    if (chosen.length === 0) {
      setNotice(config.emptyHint);
      return;
    }
    const candidate = catalog.resolveCandidate(modelSelection.model);
    if (candidate === null) {
      setNotice("先选一个支持文生图（T2I）的模型");
      return;
    }
    setNotice("");
    setBatchError("");
    setGenerating(true);
    cancelled.current.clear();
    for (const dispose of disposers.current.values()) {
      dispose();
    }
    disposers.current.clear();
    const workflowId = workflowIdFromCandidateValue(modelSelection.model);
    const paramsSnapshot = { ...generationParams };
    const suffixSnapshot = config.generationSuffix?.(paramsSnapshot) ?? "";
    const nextResults: Record<string, ResearchResult> = {};
    for (const preset of chosen) {
      nextResults[preset.id] = { generationParams: paramsSnapshot, status: "pending" };
    }
    setResults(nextResults);
    try {
      await runWithConcurrency(chosen, WORKSHOP_BATCH_CONCURRENCY, async (preset) => {
        try {
          const result = await generateOne({
            config,
            generationParams: paramsSnapshot,
            generationSuffix: suffixSnapshot,
            modelName: candidate.name,
            onDisposer: (taskId, dispose) => {
              disposers.current.set(taskId, dispose);
            },
            onPending: (taskId) => {
              if (!cancelled.current.has(preset.id)) {
                patchResult(preset.id, {
                  generationParams: paramsSnapshot,
                  status: "pending",
                  taskId,
                });
              }
            },
            preset,
            promptNote,
            workflowId,
          });
          if (!cancelled.current.has(preset.id)) {
            patchResult(preset.id, result);
            if (result.url !== undefined) {
              rememberPresetThumb(config.libraryKey ?? "", preset.id, result.url);
            }
          }
        } catch (error) {
          if (cancelled.current.has(preset.id) || error instanceof LibraryTaskCancelledError) {
            return;
          }
          patchResult(preset.id, { error: errorMessage(error), status: "failed" });
        }
      });
    } catch (error) {
      setBatchError(errorMessage(error));
    } finally {
      setGenerating(false);
    }
  }, [
    catalog,
    config,
    generationParams,
    modelSelection.model,
    patchResult,
    promptNote,
    selectedPresets,
  ]);

  /** 只重跑一条：与整批 generate 同一条生成链，但不碰其它格的结果。 */
  const retryOne = useCallback(
    async (id: string): Promise<void> => {
      if (generating) {
        return;
      }
      const preset = config.presets.find((item) => item.id === id);
      const candidate = catalog.resolveCandidate(modelSelection.model);
      if (preset === undefined) {
        return;
      }
      if (candidate === null) {
        setNotice("先选一个支持文生图（T2I）的模型");
        return;
      }
      const paramsSnapshot = { ...generationParams };
      const suffixSnapshot = config.generationSuffix?.(paramsSnapshot) ?? "";
      const workflowId = workflowIdFromCandidateValue(modelSelection.model);
      cancelled.current.delete(id);
      setGenerating(true);
      patchResult(id, { generationParams: paramsSnapshot, status: "pending" });
      try {
        const result = await generateOne({
          config,
          generationParams: paramsSnapshot,
          generationSuffix: suffixSnapshot,
          modelName: candidate.name,
          onDisposer: (taskId, dispose) => {
            disposers.current.set(taskId, dispose);
          },
          onPending: (taskId) => {
            if (!cancelled.current.has(id)) {
              patchResult(id, { generationParams: paramsSnapshot, status: "pending", taskId });
            }
          },
          preset,
          promptNote,
          workflowId,
        });
        if (!cancelled.current.has(id)) {
          patchResult(id, result);
          if (result.url !== undefined) {
            rememberPresetThumb(config.libraryKey ?? "", id, result.url);
          }
        }
      } catch (error) {
        if (!cancelled.current.has(id) && !(error instanceof LibraryTaskCancelledError)) {
          patchResult(id, { error: errorMessage(error), status: "failed" });
        }
      } finally {
        setGenerating(false);
      }
    },
    [catalog, config, generating, generationParams, modelSelection.model, patchResult, promptNote],
  );

  /** 单条取消只对本地工作流通道生效（远端通道没有可取消的任务行）。 */
  const cancelOne = useCallback(
    async (id: string): Promise<void> => {
      const current = results[id];
      if (current?.status !== "pending" || current.taskId === undefined || current.taskId === "") {
        return;
      }
      const taskId = current.taskId;
      const name = config.presets.find((preset) => preset.id === id)?.name ?? id;
      cancelled.current.add(id);
      patchResult(id, { status: "cancelling", taskId });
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
        patchResult(id, { status: "cancelled", taskId });
        return;
      }
      cancelled.current.delete(id);
      patchResult(id, { status: "pending", taskId });
    },
    [config.presets, patchResult, results],
  );

  return {
    batchError,
    cancelOne,
    catalog,
    clearAll,
    copy,
    filtered,
    generate,
    generating,
    generationParams,
    modelSelection,
    notice,
    prompt,
    promptNote,
    query,
    results,
    retryOne,
    selectAll,
    selectVisible: selection.selectAll,
    selectedIds: selection.selected,
    selectedPresets,
    setGenerationParam,
    setModelSelection,
    setPromptNote,
    setQuery,
    togglePreset,
  };
}
