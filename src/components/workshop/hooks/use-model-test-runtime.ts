"use client";

// ── 工坊「测试模型能力」：生成动作、JSON 应用与请求预览接线（从 use-model-test 拆出）
// 生成动作本身收在 useModelTestGenerate，这里只接当前格的会话、请求预览与
// 请求行派生，并把对外的 generate / cancelGenerate 等入口转给视图。

import { useCallback, useMemo } from "react";

import { useModelTestGenerate } from "./use-model-test-generate";
import { useApplyJsonValues } from "./use-model-test-json";
import { useRequestPreview } from "./use-model-test-request-preview";
import { useModelTestPreviewRow } from "./use-model-test-preview-row";
import { usePreviewRowsReader } from "./use-model-test-session";
import type { ModelTestCore } from "./use-model-test-core";
import type { ModelTestSetup } from "./use-model-test-setup";

import {
  summarizeGeneratingSessions,
  type ChatParameters,
  type ModelTestValues,
} from "../model-test-config";

export function useModelTestRuntime(core: ModelTestCore, setup: ModelTestSetup) {
  const {
    activeKey,
    activeKeyRef,
    activeSession,
    allCandidates,
    appendResponseRows,
    appendTaskLog,
    cancelControllersRef,
    chatTest,
    contract,
    inputMode,
    inputRows,
    kind,
    mode,
    nativeState,
    patchSession,
    referenceGroup,
    runHistory,
    selectedCandidate,
    selectedModel,
    sessions,
    setCancelController,
  } = core;
  const { buildBodies, dropReprintPrefill, values } = setup;

  const chatParameters = activeSession.chatParameters;
  const getPreviewRows = usePreviewRowsReader(sessions);
  /* 生成动作（对话 / 本地工作流 / 中继三条通道的编排）收在 useModelTestGenerate。 */
  const { generate: generateSession } = useModelTestGenerate({
    allCandidates,
    buildBodies,
    chatTest,
    contract,
    getPreviewRows,
    inputMode,
    inputRows,
    kind,
    mode,
    native: nativeState,
    onRunRecord: runHistory.recordRun,
    referenceGroup,
    selectedCandidate,
    selectedModel,
    patchSession,
    appendResponseRows,
    appendTaskLog,
    chatParameters,
    setCancelController,
    values,
  });
  const generate = useCallback(
    (
      key?: string,
      valuesOverride?: ModelTestValues,
      referenceImagesOverride?: Array<string>,
      chatParametersOverride?: ChatParameters,
    ) =>
      generateSession(
        key ?? activeKeyRef.current,
        valuesOverride,
        referenceImagesOverride,
        chatParametersOverride,
      ),
    [activeKeyRef, generateSession],
  );

  /* JSON 输入模式的解析与应用收在 useApplyJsonValues；贴 JSON 是一次用户接管：
   * 历史「重试」的预填层一并退场。 */
  const { applyJsonValues } = useApplyJsonValues({
    values,
    activeKeyRef,
    inputRows,
    mode,
    patchSession,
    onApplied: dropReprintPrefill,
  });

  /** 取消当前格（或指定格）的生成。 */
  const cancelGenerate = useCallback(
    (key?: string) => {
      cancelControllersRef.current.get(key ?? activeKeyRef.current)?.abort();
    },
    [activeKeyRef, cancelControllersRef],
  );

  /** 预览失败的出口（与生成失败同一反馈位：失败必须可见）。 */
  const showPreviewError = useCallback(
    (text: string) => {
      patchSession(activeKeyRef.current, { notice: { kind: "err", text } });
    },
    [activeKeyRef, patchSession],
  );
  const reportPreviewError = useCallback(
    (sessionKey: string, text: string) => {
      patchSession(sessionKey, { notice: { kind: "err", text } });
    },
    [patchSession],
  );
  /* 生成前的「准备请求」读数：子 hook 里走服务端 dry-run，现算实际上游请求
   * 并落在当前格；生成中不清空、不重算。工作流候选跳过 —— dry-run 是 API
   * 中继的预演，本地通道没有这一步。 */
  useRequestPreview({
    buildBodies,
    busy: activeSession.generating,
    kind,
    onError: reportPreviewError,
    selectedModel,
    sessionKey: activeKey,
    values,
    patchSession,
    skip: selectedCandidate?.workflow === undefined ? false : true,
  });
  /* 生成前的「本地提交」行：与点生成那一步同一份组装（buildBodies + relayDebugRow，
   * 两处各拼一套必然漂移）。派生本体收在 deriveLocalPreviewRow，这里只剩接线。 */
  const localPreviewRow = useModelTestPreviewRow({
    buildBodies,
    chatParameters,
    inputMode,
    kind,
    mode,
    native: nativeState,
    selectedCandidate,
    selectedModel,
    values,
  });
  /* 当前格的请求行 = 本地提交 + 实际请求（生成后保留，仅徽标翻转；实际请求
   * 来自该格会话的 dry-run 读数）。 */
  const requestRows = useMemo(() => {
    const submission = activeSession.submissionRow ?? localPreviewRow;
    return submission === null
      ? [...activeSession.previewRows]
      : [submission, ...activeSession.previewRows];
  }, [activeSession.previewRows, activeSession.submissionRow, localPreviewRow]);

  /* 左栏「生成中」标记的读数：全部格聚合，随 sessions 变化（任一格开始 / 结束
   * 生成都会重算）。 */
  const generatingIndex = useMemo(() => summarizeGeneratingSessions(sessions), [sessions]);

  return {
    applyJsonValues,
    cancelGenerate,
    generate,
    generatingIndex,
    requestRows,
    showPreviewError,
  };
}
