"use client";

// ── 工坊「测试模型能力」：表单值、重试预填与选择动作（从 use-model-test 拆出）
// 把 values 派生、用途 / 模式 / 模型切换、表单值写入与请求体组装收在一处，
// 主 hook 只负责把基座与动作接到 controller。

import { useCallback, useMemo } from "react";

import { useModelTestReprint } from "./use-model-test-reprint";
import { useModelTestRestoreRun } from "./use-model-test-restore-run";
import { useModelTestFormActions } from "./use-model-test-form-actions";
import type { ModelTestCore } from "./use-model-test-core";

import {
  buildCandidateLabels,
  buildRequestBodies,
  defaultModeForKind,
  defaultSizeValues,
  pickWorkshopInputValues,
  workflowSupportsMode,
  type ModelTestKind,
  type ModelTestValues,
} from "../model-test-config";

export function useModelTestSetup(core: ModelTestCore) {
  const {
    activeKeyRef,
    activeSession,
    adaptersByModel,
    candidates,
    kind,
    mode,
    modeCandidates,
    patchSession,
    referenceGroup,
    selectedCandidate,
    selectedModel,
    setKindState,
    setModeState,
    setSelectedModel,
    workflowDefaults,
    workflowDefaultsReady,
    workflowTarget,
    workflowsReady,
  } = core;

  const { reprintPrefill, dropReprintPrefill, applyReprintPrefill } = useModelTestReprint({
    candidates,
    fallbackLocate: workflowTarget.fallbackLocate,
    mode,
    referenceGroup,
    selectedModel,
    setKindState,
    setSelectedModel,
    setModeState,
    workflowsReady,
  });
  const { restoreRun, viewRun } = useModelTestRestoreRun({
    dropReprintPrefill,
    patchSession,
    referenceGroup,
    setKindState,
    setModeState,
    setSelectedModel,
  });

  /* 表单值随格走：会话已写值优先；否则播工作流默认或通用档，
   * 最后叠历史「重试」预填（仅在当前模式且会话为空时）。 */
  const values = useMemo(() => {
    const base =
      Object.keys(activeSession.values).length > 0
        ? activeSession.values
        : workflowDefaultsReady
          ? { ...defaultSizeValues(mode), ...workflowDefaults }
          : {};
    if (reprintPrefill === null || reprintPrefill.mode !== mode) {
      return base;
    }
    return { ...base, ...pickWorkshopInputValues(reprintPrefill.inputs ?? {}) };
  }, [activeSession.values, mode, workflowDefaults, workflowDefaultsReady, reprintPrefill]);

  /* 下拉只显示模型标签；同名候选由左栏树的来源目录区分，无标签工作流已在候选过滤阶段移除。 */
  const candidateLabels = useMemo(() => buildCandidateLabels(modeCandidates), [modeCandidates]);
  const setKind = useCallback(
    (next: ModelTestKind) => {
      setKindState(next);
      setSelectedModel("");
      const nextMode = defaultModeForKind(next);
      setModeState(nextMode);
      referenceGroup.reset();
      /* 运行态按格隔离：切用途不删别的格的状态。 */
    },
    [referenceGroup, setKindState, setModeState, setSelectedModel],
  );

  const setMode = useCallback(
    (next: string) => {
      setModeState(next);
      /* 模式收窄后当前模型可能不支持新模式 → 清掉选择、下拉回占位态；工作流候选
       * 按 modes 声明判支持，远端候选按适配器判。 */
      if (selectedCandidate?.workflow !== undefined) {
        if (!workflowSupportsMode(selectedCandidate.workflow, next)) {
          setSelectedModel("");
        }
      } else if (selectedModel !== "") {
        const supports = adaptersByModel?.[selectedModel]?.some((a) => a.mode === next) ?? false;
        if (!supports) {
          setSelectedModel("");
        }
      }
      referenceGroup.reset();
      /* 运行态按格隔离：切模式不删别的格的状态。 */
    },
    [
      adaptersByModel,
      referenceGroup,
      selectedCandidate,
      selectedModel,
      setModeState,
      setSelectedModel,
    ],
  );

  const selectModel = useCallback(
    (name: string) => {
      setSelectedModel(name);
      /* 表单值随格走：切模型不丢已填参数，新格默认档由播种效应初始化。
       * 参考图不清（用户口径）：对比挑选要来回切模型，选好的跟着留 ——
       * 它跟用途 / 模式走（切用途 / 切模式才清）。 */
    },
    [setSelectedModel],
  );

  const { patchValue, patchValues, randomizePrompt, setInputFromFile } = useModelTestFormActions({
    activeKeyRef,
    dropReprintPrefill,
    patchSession,
    values,
  });

  const addReferenceImages = useCallback(
    (files: Array<File>) => referenceGroup.add(files),
    [referenceGroup],
  );

  /* 移除参考图：直取子 hook 里已 memo 的那一枚（deps 空、引用恒稳定）。 */
  const removeReferenceImage = referenceGroup.remove;

  /* 请求体组装的唯一入口：本地提交行、预览、真实调用三处共用同一份结果；
   * 值显式入参，生成可带覆盖值（JSON 输入模式）。 */
  const buildBodies = useCallback(
    (
      valuesInput: ModelTestValues,
      referenceImages = referenceGroup.images,
      target?: { kind: ModelTestKind; mode: string; model: string },
    ) =>
      buildRequestBodies({
        kind: target?.kind ?? kind,
        mode: target?.mode ?? mode,
        model: target?.model ?? selectedModel,
        referenceImages,
        values: valuesInput,
      }),
    [kind, mode, referenceGroup.images, selectedModel],
  );

  return {
    addReferenceImages,
    applyReprintPrefill,
    buildBodies,
    candidateLabels,
    dropReprintPrefill,
    patchValue,
    patchValues,
    randomizePrompt,
    removeReferenceImage,
    reprintPrefill,
    restoreRun,
    selectModel,
    setInputFromFile,
    setKind,
    setMode,
    values,
    viewRun,
  };
}

export type ModelTestSetup = ReturnType<typeof useModelTestSetup>;
