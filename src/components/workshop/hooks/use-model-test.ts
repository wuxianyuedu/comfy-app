"use client";

// ── 工坊「测试模型能力」：逻辑层（规范 17 §17.2 第②层）──────────────────────
// 候选来自配置 / 工作流库，运行态按「用途 + 模式 + 模型」一格一份；视图只渲染。

import { useModelTestCore } from "./use-model-test-core";
import { useModelTestSetup } from "./use-model-test-setup";
import { useModelTestRuntime } from "./use-model-test-runtime";

import type { ModelTestController } from "./model-test-controller";

/** 一次测试的结果（工坊同款输出：图片 URL / 视频 URL / 对话回复文本）。
 *  定义住在 use-model-test-generate（生成动作的产物类型）。 */
export type { ModelTestController } from "./model-test-controller";

// 对话 / 工作流 / 中继本地提交行派生见 model-test-preview.ts。
export function useModelTest(): ModelTestController {
  const core = useModelTestCore();
  const setup = useModelTestSetup(core);
  const runtime = useModelTestRuntime(core, setup);

  return {
    ...core.workflowTarget,
    candidates: core.modeCandidates,
    catalogErrors: core.catalogErrors,
    catalogRetrying: core.catalogRetrying,
    runs: core.runHistory.runs,
    storageNotice: core.runHistory.storageNotice,
    clearRuns: core.runHistory.clearRuns,
    candidateLabels: setup.candidateLabels,
    contractSizeSource: core.contract?.sizeSource ?? null,
    responseRows: core.activeSession.responseRows,
    usage: core.activeSession.usage,
    requestRows: runtime.requestRows,
    kindCandidateCount: core.kindCandidateCount,
    inputRows: core.inputRows,
    applyJsonValues: runtime.applyJsonValues,
    kind: core.kind,
    error: core.activeSession.error,
    generating: core.activeSession.generating,
    generatingSince: core.activeSession.generatingSince,
    generatingByKind: runtime.generatingIndex.byKind,
    generatingByMode: runtime.generatingIndex.byMode,
    generatingModels: runtime.generatingIndex.models,
    cancelGenerate: runtime.cancelGenerate,
    referenceImages: core.referenceGroup.images,
    addReferenceImages: setup.addReferenceImages,
    removeReferenceImage: setup.removeReferenceImage,
    adapters: core.adapters,
    mode: core.mode,
    inputMode: core.inputMode,
    jsonText: core.jsonText,
    sessionKey: core.activeKey,
    setInputMode: core.setInputMode,
    setJsonText: core.setJsonText,
    modeTabs: core.modeTabs,
    notice: core.activeSession.notice,
    /* 拖拽上传等输入侧错误与生成失败走同一条 notice 反馈位：
     * 输入行只把读数递上来，落到哪个格由这里统一接管。 */
    showNotice: runtime.showPreviewError,
    generate: runtime.generate,
    openBusy: core.openBusy,
    openResultInBrowser: core.openResultInBrowser,
    loading: core.loading,
    selectedCandidate: core.selectedCandidate,
    selectedModel: core.selectedModel,
    selectedWorkflow: core.selectedCandidate?.workflow ?? null,
    sessions: core.sessions,
    workflowIO: core.workflowIO,
    workflowDetailLoading: core.workflowDetailLoading,
    workflowDetailError: core.workflowDetailError,
    retryWorkflowDetail: core.retryWorkflowDetail,
    nativeValues: core.nativeValues,
    setNativeValues: core.setNativeValues,
    nativeSeedModes: core.nativeSeedModes,
    setNativeSeedMode: core.setNativeSeedMode,
    taskLogs: core.activeSession.taskLogs,
    taskId: core.activeSession.taskId,
    workflowProgress: core.activeSession.workflowProgress,
    setInputFromFile: setup.setInputFromFile,
    setKind: setup.setKind,
    setMode: setup.setMode,
    selectModel: setup.selectModel,
    patchValue: setup.patchValue,
    patchValues: setup.patchValues,
    randomizePrompt: setup.randomizePrompt,
    reprintPrefill: setup.reprintPrefill,
    applyReprintPrefill: setup.applyReprintPrefill,
    restoreRun: setup.restoreRun,
    viewRun: setup.viewRun,
    ...core.chat,
    result: core.activeSession.result,
    retryCatalog: core.retryCatalog,
    values: setup.values,
  };
}
