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

import { LibraryTaskCancelledError } from "~/components/studio/hooks/library-image-task";
import { useLibrarySelection } from "~/components/studio/hooks/use-library-selection";
import { useResearchEval } from "~/components/studio/research/hooks/use-research-eval";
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
import { WORKSHOP_BATCH_CONCURRENCY } from "~/lib/workshop/generation-client";

export type { ResearchLibraryConfig, ResearchResult } from "../research-library-types";
import type { ResearchLibraryConfig, ResearchResult } from "../research-library-types";
import { composePrompt, errorMessage, generateOne } from "../research-generate-core";
import { splitEvalKey } from "../research-eval-key";

/** 视图只依赖这一组状态与动作；各页传进来的 controller 是它的实现。 */
export type ResearchLibraryController<P extends ResearchPreset> = {
  /** 整批级失败（与校验提示分开一档；#6113）。 */
  batchError: string;
  cancelOne: (id: string) => Promise<void>;
  clearAll: () => void;
  copy: (text: string) => void;
  /** 横评格清单（生成时定格，渲染与重试都按它来）。 */
  evalCells?: ReadonlyArray<{ key: string; label: string }>;
  /** 横评模型候选（取前若干个 T2I 候选）；视图用它渲染勾选 chips。 */
  evalModelOptions?: ReadonlyArray<{ label: string; value: string }>;
  /** 横评（维度 C）：勾中的模型候选值（远端模型名或 wf:: 工作流）。 */
  evalModels?: ReadonlyArray<string>;
  filtered: ReadonlyArray<P>;
  generate: () => Promise<void>;
  /** 同预设 × 多模型横评生成。 */
  generateEval?: () => Promise<void>;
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
  /** 失败格批量重试（维度 C）；未接的库不给按钮。 */
  retryFailed?: () => Promise<void>;
  /** 只重跑一条（失败卡上的「按同配方重试」）；旧库未接时视图回落 `generate`。
   *  横评格传复合键（`预设id::模型`），按它锁定的模型重跑。 */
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
  /** 横评模型 chip 的勾选切换；未接的库不渲染横评区。 */
  toggleEvalModel?: (value: string) => void;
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

  /* 横评（维度 C）：状态与编排收在 useResearchEval（拆件），这里只接线。 */
  const { evalCells, evalModels, evalModelOptions, generateEval, toggleEvalModel } =
    useResearchEval({
      cancelled,
      catalog,
      config,
      disposers,
      generationParams,
      patchResult,
      promptNote,
      selectedPresets,
      setBatchError,
      setGenerating,
      setNotice,
      setResults,
    });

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

  /** 只重跑一条：与整批 generate 同一条生成链，但不碰其它格的结果。
   *  横评复合键按格内锁定的模型重跑，不吃当前模型选择。 */
  const retryOne = useCallback(
    async (id: string): Promise<void> => {
      if (generating) {
        return;
      }
      const { modelValue, presetId } = splitEvalKey(id);
      const preset = config.presets.find((item) => item.id === presetId);
      const modelSource = modelValue ?? modelSelection.model;
      const candidate = catalog.resolveCandidate(modelSource);
      if (preset === undefined) {
        return;
      }
      if (candidate === null) {
        setNotice("先选一个支持文生图（T2I）的模型");
        return;
      }
      const paramsSnapshot = { ...generationParams };
      const suffixSnapshot = config.generationSuffix?.(paramsSnapshot) ?? "";
      const workflowId = workflowIdFromCandidateValue(modelSource);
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

  /** 失败格批量重试（维度 C）：逐格串行走 retryOne，一格失败不拖累其余。 */
  const retryFailed = useCallback(async (): Promise<void> => {
    const ids = config.presets
      .filter((preset) => results[preset.id]?.status === "failed")
      .map((preset) => preset.id);
    for (const id of ids) {
      // oxlint-disable-next-line no-await-in-loop -- 逐格串行重试：一格失败不拖累其余，并发重试会放大同一错误
      await retryOne(id);
    }
  }, [config.presets, results, retryOne]);

  /** 单条取消只对本地工作流通道生效（远端通道没有可取消的任务行）。 */
  const cancelOne = useCallback(
    async (id: string): Promise<void> => {
      const current = results[id];
      if (current?.status !== "pending" || current.taskId === undefined || current.taskId === "") {
        return;
      }
      const taskId = current.taskId;
      const { presetId } = splitEvalKey(id);
      const name = config.presets.find((preset) => preset.id === presetId)?.name ?? id;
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
    evalCells,
    evalModels,
    evalModelOptions,
    filtered,
    generate,
    generateEval,
    generating,
    generationParams,
    modelSelection,
    notice,
    prompt,
    promptNote,
    query,
    results,
    retryFailed,
    retryOne,
    selectAll,
    selectVisible: selection.selectAll,
    selectedIds: selection.selected,
    selectedPresets,
    setGenerationParam,
    setModelSelection,
    setPromptNote,
    setQuery,
    toggleEvalModel,
    togglePreset,
  };
}
