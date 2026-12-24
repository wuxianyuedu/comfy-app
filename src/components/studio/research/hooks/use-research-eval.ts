"use client";

/**
 * 素材库「同预设 × 多模型横评」的逻辑层（维度 C · Stage 3）：从 `use-research-library`
 * 拆出来单独成文件（文件长度硬闸）。格键 = `预设id::模型候选值`（见 research-eval-key），
 * 生成链路复用 `research-generate-core` 的单条实现，不复制生成逻辑（硬规则 20）。
 */
import { useCallback, useMemo, useState, type RefObject } from "react";

import { LibraryTaskCancelledError } from "~/components/studio/hooks/library-image-task";
import { rememberPresetThumb } from "~/components/studio/research/research-preset-thumbs";
import { EVAL_SEP, splitEvalKey } from "~/components/studio/research/research-eval-key";
import { errorMessage, generateOne } from "~/components/studio/research/research-generate-core";
import { runWithConcurrency } from "~/lib/async/async-pool";
import { WORKSHOP_BATCH_CONCURRENCY } from "~/lib/workshop/generation-client";
import {
  candidateValue,
  workflowIdFromCandidateValue,
} from "~/components/workshop/model-test-config-candidates";

import type { ResearchLibraryConfig, ResearchResult } from "../research-library-types";
import type { ResearchPreset } from "../research-preset-types";
import type { ModelCatalog } from "~/components/workshop/hooks/use-model-catalog";

export function useResearchEval<P extends ResearchPreset>(deps: {
  cancelled: RefObject<Set<string>>;
  catalog: ModelCatalog;
  config: ResearchLibraryConfig<P>;
  disposers: RefObject<Map<string, () => void>>;
  generationParams: Record<string, string>;
  patchResult: (id: string, next: ResearchResult) => void;
  promptNote: string;
  selectedPresets: ReadonlyArray<P>;
  setBatchError: (text: string) => void;
  setGenerating: (value: boolean) => void;
  setNotice: (text: string) => void;
  /** 结果表写入口（横评格并进同一张表，键是复合键）。 */
  setResults: (next: Record<string, ResearchResult>) => void;
}) {
  const {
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
  } = deps;
  const [evalModels, setEvalModels] = useState<ReadonlyArray<string>>([]);
  const [evalCells, setEvalCells] = useState<ReadonlyArray<{ key: string; label: string }>>([]);

  const toggleEvalModel = useCallback((value: string) => {
    setEvalModels((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value],
    );
  }, []);

  /* 横评候选清单：取前若干个 T2I 候选，value 用下拉同一套取值空间。 */
  const evalModelOptions = useMemo(
    () =>
      catalog.candidates.slice(0, 8).map((item) => ({
        label: item.name,
        value: candidateValue(item),
      })),
    [catalog],
  );

  /** 同一批勾选预设 × 各勾选模型各出一张，格键 = `预设id::模型`。 */
  const generateEval = useCallback(async (): Promise<void> => {
    const chosen = selectedPresets;
    if (chosen.length === 0 || evalModels.length === 0) {
      setNotice("横评要同时勾选预设与至少一个模型");
      return;
    }
    const paramsSnapshot = { ...generationParams };
    const suffixSnapshot = config.generationSuffix?.(paramsSnapshot) ?? "";
    const cells = chosen.flatMap((preset) =>
      evalModels.map((model) => ({
        key: `${preset.id}${EVAL_SEP}${model}`,
        label: `${preset.name} · ${catalog.resolveCandidate(model)?.name ?? model}`,
      })),
    );
    setNotice("");
    setBatchError("");
    setGenerating(true);
    cancelled.current.clear();
    for (const dispose of disposers.current.values()) {
      dispose();
    }
    disposers.current.clear();
    setEvalCells(cells);
    const nextResults: Record<string, ResearchResult> = {};
    for (const cell of cells) {
      nextResults[cell.key] = { generationParams: paramsSnapshot, status: "pending" };
    }
    setResults(nextResults);
    try {
      await runWithConcurrency(cells, WORKSHOP_BATCH_CONCURRENCY, async (cell) => {
        const { modelValue, presetId } = splitEvalKey(cell.key);
        const preset = config.presets.find((item) => item.id === presetId);
        const candidate = modelValue === null ? null : catalog.resolveCandidate(modelValue);
        if (preset === undefined || modelValue === null || candidate === null) {
          patchResult(cell.key, { error: "模型候选不可用", status: "failed" });
          return;
        }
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
              if (!cancelled.current.has(cell.key)) {
                patchResult(cell.key, {
                  generationParams: paramsSnapshot,
                  status: "pending",
                  taskId,
                });
              }
            },
            preset,
            promptNote,
            workflowId: workflowIdFromCandidateValue(modelValue),
          });
          if (!cancelled.current.has(cell.key)) {
            patchResult(cell.key, result);
            if (result.url !== undefined) {
              rememberPresetThumb(config.libraryKey ?? "", presetId, result.url);
            }
          }
        } catch (error) {
          if (cancelled.current.has(cell.key) || error instanceof LibraryTaskCancelledError) {
            return;
          }
          patchResult(cell.key, { error: errorMessage(error), status: "failed" });
        }
      });
    } catch (error) {
      setBatchError(errorMessage(error));
    } finally {
      setGenerating(false);
    }
  }, [
    cancelled,
    catalog,
    config,
    disposers,
    evalModels,
    generationParams,
    patchResult,
    promptNote,
    selectedPresets,
    setBatchError,
    setGenerating,
    setNotice,
    setResults,
  ]);

  return { evalCells, evalModels, evalModelOptions, generateEval, toggleEvalModel };
}
