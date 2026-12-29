"use client";

// ── 工坊「测试模型能力」：状态、会话与候选索引基座（从 use-model-test 拆出）
// 持有按「用途 + 模式 + 模型」一格一份的运行态、参考图组、候选索引与本地
// 工作流详情读数；视图只消费编排后的 controller。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { emptyModelTestSession, type ModelTestSession } from "./use-model-test-generate";
import { useModelTestChatParameters } from "./use-model-test-chat-parameters";
import { useModelTestSessionMutators } from "./use-model-test-session";
import { useReferenceImageGroup } from "./use-reference-image-group";
import { useOpenResultInBrowser } from "./use-open-result-in-browser";
import { useModelTestRuns } from "../model-test-runs";
import { useTestCatalog } from "./use-model-test-catalog";
import { useModelTestNativeIo } from "./use-model-test-native-io";
import { useWorkflowLocate } from "./use-workflow-locate";
import { useWorkflowModeDefaults } from "./use-workflow-mode-defaults";

import { useTRPC, useTRPCClient, type RouterInputs } from "~/trpc/react";

import {
  defaultModeForKind,
  modelTestSessionKey,
  type ModelTestCatalogErrors,
  type ModelTestKind,
} from "../model-test-config";

export function useModelTestCore() {
  const trpc = useTRPC();
  const [kind, setKindState] = useState<ModelTestKind>("image");
  const [selectedModel, setSelectedModel] = useState("");
  /* 模式由左栏页签选：初值取该用途第一个生成类模式，不从适配器播种。
   * 运行态按「用途 + 模式 + 模型」一格一份（含表单值）。 */
  const [mode, setModeState] = useState(() => defaultModeForKind("image"));
  const [sessions, setSessions] = useState<Record<string, ModelTestSession>>({});
  const runHistory = useModelTestRuns();

  /* 当前格的键：用途 + 模式 + 模型（候选取值空间 = 模型名 / wf::<id>）。 */
  const activeKey = modelTestSessionKey(kind, mode, selectedModel);
  /* 回调里读「当前格」用 ref 转发，保持回调身份稳定（每次渲染后同步）。 */
  const activeKeyRef = useRef(activeKey);
  useEffect(() => {
    activeKeyRef.current = activeKey;
  });
  const activeSession = sessions[activeKey] ?? emptyModelTestSession();
  const { appendResponseRows, appendTaskLog, patchSession } =
    useModelTestSessionMutators(setSessions);
  const jsonText = activeSession.jsonText;
  const setJsonText = useCallback(
    (value: string) => {
      patchSession(activeKeyRef.current, { jsonText: value });
    },
    [activeKeyRef, patchSession],
  );
  const chat = useModelTestChatParameters({
    activeChatParameters: activeSession.chatParameters,
    activeKey,
    activeKeyRef,
    patchSession,
  });
  /* 每格自己的取消句柄：取消只中止那一格的任务。 */
  const cancelControllersRef = useRef<Map<string, AbortController>>(new Map());
  const setCancelController = useCallback((key: string, controller: AbortController | null) => {
    if (controller === null) {
      cancelControllersRef.current.delete(key);
      return;
    }
    cancelControllersRef.current.set(key, controller);
  }, []);
  /* 参考图组：表单级共享状态（切模型重置）。 */
  const referenceGroup = useReferenceImageGroup((text) => {
    patchSession(activeKeyRef.current, { error: text });
  });

  /* 产物原链交给系统浏览器（服务端 openExternal；免重编壳）。 */
  const { openBusy, openResultInBrowser } = useOpenResultInBrowser({
    activeKeyRef,
    patchSession,
  });
  /* 对话测试：向本地 / 远端被测模型发一条提示词，返回补全与耗时。 */
  const trpcClient = useTRPCClient();
  const chatTest = useCallback(
    (input: RouterInputs["llm"]["chatTest"], signal: AbortSignal) =>
      trpcClient.llm.chatTest.mutate(input, { signal }),
    [trpcClient],
  );

  /* 候选 / 契约 / 适配器索引：取数与派生收在 useTestCatalog。 */
  const {
    adapters,
    adaptersByModel,
    allCandidates,
    candidates,
    contract,
    errors: catalogErrorsRaw,
    inputRows,
    kindCandidateCount,
    loading,
    modeCandidates,
    modeTabs,
    retry: retryCatalog,
    retrying: catalogRetrying,
    selectedCandidate,
    workflowsReady,
  } = useTestCatalog({ kind, mode, selectedModel, trpc });

  /* 对话用途不用工作流候选，不把工作流失败塞进提示。 */
  const catalogErrors = useMemo<ModelTestCatalogErrors>(
    () => (kind === "chat" ? { ...catalogErrorsRaw, workflows: null } : catalogErrorsRaw),
    [catalogErrorsRaw, kind],
  );

  /* 本地工作流候选的模式默认值与就绪位：详情没 settle 前不摆通用默认。 */
  const {
    retryWorkflowDetail,
    workflowDefaults,
    workflowDefaultsReady,
    workflowDetailError,
    workflowDetailLoading,
    workflowIO,
  } = useWorkflowModeDefaults(selectedCandidate, mode);
  const {
    inputMode,
    nativeSeedModes,
    nativeState,
    nativeValues,
    setInputMode,
    setNativeSeedMode,
    setNativeValues,
  } = useModelTestNativeIo({
    activeKeyRef,
    activeSession,
    mode,
    patchSession,
    selectedCandidate,
    workflowIO,
  });

  /* 工作流库「测试」的落位收在 useWorkflowLocate。 */
  const workflowTarget = useWorkflowLocate(allCandidates, workflowsReady);

  return {
    activeKey,
    activeKeyRef,
    activeSession,
    adapters,
    adaptersByModel,
    allCandidates,
    appendResponseRows,
    appendTaskLog,
    cancelControllersRef,
    candidates,
    catalogErrors,
    catalogRetrying,
    chat,
    chatTest,
    contract,
    inputMode,
    inputRows,
    jsonText,
    kind,
    kindCandidateCount,
    loading,
    mode,
    modeCandidates,
    modeTabs,
    nativeSeedModes,
    nativeState,
    nativeValues,
    openBusy,
    openResultInBrowser,
    patchSession,
    referenceGroup,
    retryCatalog,
    retryWorkflowDetail,
    runHistory,
    selectedCandidate,
    selectedModel,
    sessions,
    setCancelController,
    setInputMode,
    setJsonText,
    setKindState,
    setModeState,
    setNativeSeedMode,
    setNativeValues,
    setSelectedModel,
    workflowDefaults,
    workflowDefaultsReady,
    workflowDetailError,
    workflowDetailLoading,
    workflowIO,
    workflowTarget,
    workflowsReady,
  };
}

export type ModelTestCore = ReturnType<typeof useModelTestCore>;
