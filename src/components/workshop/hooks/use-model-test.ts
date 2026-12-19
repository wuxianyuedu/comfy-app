"use client";

// ── 工坊「测试模型能力」：逻辑层（规范 17 §17.2 第②层）──────────────────────
// 候选来自配置 / 工作流库，运行态按「用途 + 模式 + 模型」一格一份；视图只渲染。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { readFileAsDataUrl } from "~/lib/file-io";
import { runAsyncAction } from "~/lib/async-action";
import { deriveLocalPreviewRow } from "./model-test-preview";

import {
  emptyModelTestSession,
  useModelTestGenerate,
  type ModelTestResult,
  type ModelTestSession,
} from "./use-model-test-generate";
import { useModelTestReprint } from "./use-model-test-reprint";
import { useModelTestRestoreRun } from "./use-model-test-restore-run";
import { useTestCatalog } from "./use-model-test-catalog";
import { useRequestPreview } from "./use-model-test-request-preview";
import { useReferenceImageGroup } from "./use-reference-image-group";
import { useApplyJsonValues } from "./use-model-test-json";
import { useOpenResultInBrowser } from "./use-open-result-in-browser";
import { useModelTestRuns } from "../model-test-runs";
import { useModelTestChatParameters } from "./use-model-test-chat-parameters";
import { useModelTestSessionMutators, usePreviewRowsReader } from "./use-model-test-session";

import { useTRPC, useTRPCClient, type RouterInputs } from "~/trpc/react";

import {
  buildRequestBodies,
  buildCandidateLabels,
  defaultModeForKind,
  defaultSizeValues,
  modelTestSessionKey,
  pickWorkshopInputValues,
  randomPromptFor,
  summarizeGeneratingSessions,
  workflowSupportsMode,
  type ChatParameters,
  type ModelTestCatalogErrors,
  type ModelTestKind,
  type ModelTestValues,
} from "../model-test-config";
import type { ModelTestController } from "./model-test-controller";
import { useWorkflowLocate } from "./use-workflow-locate";
import { useWorkflowModeDefaults } from "./use-workflow-mode-defaults";

/** 一次测试的结果（工坊同款输出：图片 URL / 视频 URL / 对话回复文本）。
 *  定义住在 use-model-test-generate（生成动作的产物类型），这里再导出。 */
export type { ModelTestResult };
export type { ModelTestController } from "./model-test-controller";

// 对话 / 工作流 / 中继本地提交行派生见 model-test-preview.ts。
export function useModelTest(): ModelTestController {
  const trpc = useTRPC();
  const [kind, setKindState] = useState<ModelTestKind>("image");
  const [selectedModel, setSelectedModel] = useState("");
  /* 模式由左栏页签选（#3635）：初值取该用途第一个生成类模式，不从适配器播种。
   * 运行态按「用途 + 模式 + 模型」一格一份（#4080 评论 12，含表单值）。 */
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
  const chat = useModelTestChatParameters({
    activeChatParameters: activeSession.chatParameters,
    activeKey,
    activeKeyRef,
    patchSession,
  });
  // 响应行 / 任务日志追加见 use-model-test-session.ts。
  /* 每格自己的取消句柄（#4080 评论 12）：取消只中止那一格的任务。 */
  const cancelControllersRef = useRef<Map<string, AbortController>>(new Map());
  const setCancelController = useCallback((key: string, controller: AbortController | null) => {
    if (controller === null) {
      cancelControllersRef.current.delete(key);
      return;
    }
    cancelControllersRef.current.set(key, controller);
  }, []);
  /* 参考图组（#3949 需求 6/7）：表单级共享状态（切模型重置）。 */
  const referenceGroup = useReferenceImageGroup((text) => {
    patchSession(activeKeyRef.current, { error: text });
  });

  /* 产物原链交给系统浏览器（服务端 openExternal；免重编壳，#3791）见子 hook。 */
  const { openBusy, openResultInBrowser } = useOpenResultInBrowser({
    activeKeyRef,
    patchSession,
  });
  /* 对话测试（#4080）：向本地 / 远端被测模型发一条提示词，返回补全与耗时。 */
  const trpcClient = useTRPCClient();
  const chatTest = useCallback(
    (input: RouterInputs["llm"]["chatTest"], signal: AbortSignal) =>
      trpcClient.llm.chatTest.mutate(input, { signal }),
    [trpcClient],
  );

  /* 候选 / 契约 / 适配器索引：取数与派生收在 useTestCatalog（§12.13 第二刀）。 */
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

  /* 对话用途不用工作流候选（#4080），不把工作流失败塞进提示。 */
  const catalogErrors = useMemo<ModelTestCatalogErrors>(
    () => (kind === "chat" ? { ...catalogErrorsRaw, workflows: null } : catalogErrorsRaw),
    [catalogErrorsRaw, kind],
  );

  /* 本地工作流候选的模式默认值与就绪位（#4633）：详情没 settle 前不摆通用默认。 */
  const { workflowDefaults, workflowDefaultsReady } = useWorkflowModeDefaults(
    selectedCandidate,
    mode,
  );

  /* 工作流库「测试」的落位（#6358）收在 useWorkflowLocate。 */
  const workflowTarget = useWorkflowLocate(allCandidates, workflowsReady);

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

  /* 表单值随格走（#4080）：会话已写值优先；否则播工作流默认（#4633）或通用档，
   * 最后叠历史「重试」预填（#4841，仅在当前模式且会话为空时）。 */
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
      /* 运行态按格隔离（#4080）：切用途不删别的格的状态。 */
    },
    [referenceGroup],
  );

  const setMode = useCallback(
    (next: string) => {
      setModeState(next);
      /* 模式收窄后当前模型可能不支持新模式 → 清掉选择、下拉回占位态；工作流候选
       * 按 modes 声明判支持（#4080 评论 4），远端候选按适配器判。 */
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
      /* 运行态按格隔离（#4080 评论 12）：切模式不删别的格的状态。 */
    },
    [adaptersByModel, referenceGroup, selectedCandidate, selectedModel],
  );

  const selectModel = useCallback((name: string) => {
    setSelectedModel(name);
    /* 表单值随格走（#4080 评论 19）：切模型不丢已填参数，新格默认档由播种效应初始化。 */
    /* 参考图不清（用户口径）：对比挑选要来回切模型，选好的跟着留 —— 它跟用途 / 模式走（切用途 / 切模式才清）。 */
  }, []);

  const patchValue = useCallback(
    (type: keyof ModelTestValues, value: string) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, { values: { ...values, [type]: value } });
    },
    [dropReprintPrefill, patchSession, values],
  );

  /* 批量更新（尺寸下拉一次写回比例 / 百万像素 / 分辨率 / 倍数四个键）。 */
  const patchValues = useCallback(
    (patch: Partial<ModelTestValues>) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, { values: { ...values, ...patch } });
    },
    [dropReprintPrefill, patchSession, values],
  );

  /* 提示词随机按钮（ISSUE #3742）：从常用样本里随机填一条。 */
  const randomizePrompt = useCallback(() => {
    dropReprintPrefill();
    patchSession(activeKeyRef.current, { values: { ...values, prompt: randomPromptFor() } });
  }, [dropReprintPrefill, patchSession, values]);

  const setInputFromFile = useCallback(
    async (type: "first-frame" | "image", file: File) => {
      /* 失败反馈走 runAsyncAction（P27：try/catch + setError 的样板不手写）。 */
      await runAsyncAction(
        async () => {
          const dataUrl = await readFileAsDataUrl(file);
          dropReprintPrefill();
          patchSession(activeKeyRef.current, { values: { ...values, [type]: dataUrl } });
          return { ok: true as const };
        },
        {
          report: (k, text) => {
            if (k === "err") {
              patchSession(activeKeyRef.current, { error: text });
            }
          },
          failureText: "读取图片失败",
        },
      );
    },
    [dropReprintPrefill, patchSession, values],
  );

  const addReferenceImages = useCallback(
    (files: Array<File>) => referenceGroup.add(files),
    [referenceGroup],
  );

  /* 移除参考图：直取子 hook 里已 memo 的那一枚（deps 空、引用恒稳定）。 */
  const removeReferenceImage = referenceGroup.remove;

  /* 请求体组装的唯一入口：本地提交行、预览、真实调用三处共用同一份结果（#3949
   * 需求 8）；值显式入参，生成可带覆盖值（JSON 输入模式，ISSUE #4769）。 */
  const buildBodies = useCallback(
    (valuesInput: ModelTestValues, referenceImages = referenceGroup.images) =>
      buildRequestBodies({
        kind,
        mode,
        model: selectedModel,
        referenceImages,
        values: valuesInput,
      }),
    [kind, mode, referenceGroup.images, selectedModel],
  );
  const chatParameters = activeSession.chatParameters;
  const getPreviewRows = usePreviewRowsReader(sessions);
  /* 生成动作（对话 / 本地工作流 / 中继三条通道的编排）收在 useModelTestGenerate。 */
  const { generate: generateSession } = useModelTestGenerate({
    buildBodies,
    chatTest,
    contract,
    getPreviewRows,
    inputRows,
    kind,
    mode,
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
    [generateSession],
  );

  /* JSON 输入模式的解析与应用（ISSUE #4769）收在 useApplyJsonValues；贴 JSON 是
   * 一次用户接管：历史「重试」的预填层一并退场（#4841）。 */
  const { applyJsonValues } = useApplyJsonValues({
    values,
    activeKeyRef,
    inputRows,
    mode,
    patchSession,
    onApplied: dropReprintPrefill,
  });

  /** 取消当前格（或指定格）的生成（#3949 需求 5 / #4080 评论 12）。 */
  const cancelGenerate = useCallback((key?: string) => {
    cancelControllersRef.current.get(key ?? activeKeyRef.current)?.abort();
  }, []);

  /** 预览失败的出口（与生成失败同一反馈位；#3637 失败必须可见）。 */
  const showPreviewError = useCallback(
    (text: string) => {
      patchSession(activeKeyRef.current, { notice: { kind: "err", text } });
    },
    [patchSession],
  );
  /* 生成前的「准备请求」读数（#3949 需求 8）：子 hook 里走服务端 dry-run，现算
   * **实际上游请求**并落在当前格；生成中不清空、不重算（#4080 评论 20）。工作流
   * 候选（#4080 评论 4）跳过 —— dry-run 是 API 中继的预演，本地通道没有这一步。 */
  useRequestPreview({
    buildBodies,
    busy: activeSession.generating,
    kind,
    onError: showPreviewError,
    selectedModel,
    sessionKey: activeKey,
    values,
    patchSession,
    skip: selectedCandidate?.workflow === undefined ? false : true,
  });
  /* 生成前的「本地提交」行（ISSUE #3995）：与点生成那一步同一份组装
   * （buildBodies + relayDebugRow，两处各拼一套必然漂移）。派生本体收在
   * `deriveLocalPreviewRow`（§12.13：主 hook 越过函数长度硬闸，按职责搬出
   * 函数体），这里只剩接线。 */
  const localPreviewRow = useMemo(
    () =>
      deriveLocalPreviewRow({
        buildBodies,
        chatParameters,
        kind,
        mode,
        selectedCandidate,
        selectedModel,
        values,
      }),
    [buildBodies, chatParameters, kind, mode, selectedCandidate, selectedModel, values],
  );
  /* 当前格的请求行 = 本地提交 + 实际请求（#4080 评论 13：生成后保留，仅徽标
   * 翻转；实际请求来自该格会话的 dry-run 读数）。 */
  const requestRows = useMemo(() => {
    const submission = activeSession.submissionRow ?? localPreviewRow;
    return submission === null
      ? [...activeSession.previewRows]
      : [submission, ...activeSession.previewRows];
  }, [activeSession.previewRows, activeSession.submissionRow, localPreviewRow]);

  /* 左栏「生成中」标记的读数（ISSUE #4838）：全部格聚合，随 sessions 变化
   * （任一格开始 / 结束生成都会重算）。 */
  const generatingIndex = useMemo(() => summarizeGeneratingSessions(sessions), [sessions]);

  return {
    ...workflowTarget,
    candidates: modeCandidates,
    catalogErrors,
    catalogRetrying,
    runs: runHistory.runs,
    clearRuns: runHistory.clearRuns,
    candidateLabels,
    responseRows: activeSession.responseRows,
    usage: activeSession.usage,
    requestRows,
    kindCandidateCount,
    inputRows,
    applyJsonValues,
    kind,
    error: activeSession.error,
    generating: activeSession.generating,
    generatingSince: activeSession.generatingSince,
    generatingByKind: generatingIndex.byKind,
    generatingByMode: generatingIndex.byMode,
    generatingModels: generatingIndex.models,
    cancelGenerate,
    referenceImages: referenceGroup.images,
    addReferenceImages,
    removeReferenceImage,
    adapters,
    mode,
    modeTabs,
    notice: activeSession.notice,
    /* 拖拽上传等输入侧错误与生成失败走同一条 notice 反馈位（#4975）：
     * 输入行只把读数递上来，落到哪个格由这里统一接管。 */
    showNotice: showPreviewError,
    generate,
    openBusy,
    openResultInBrowser,
    loading,
    selectedCandidate,
    selectedModel,
    selectedWorkflow: selectedCandidate?.workflow ?? null,
    sessions,
    taskLogs: activeSession.taskLogs,
    taskId: activeSession.taskId,
    workflowProgress: activeSession.workflowProgress,
    setInputFromFile,
    setKind,
    setMode,
    selectModel,
    patchValue,
    patchValues,
    randomizePrompt,
    reprintPrefill,
    applyReprintPrefill,
    restoreRun,
    viewRun,
    ...chat,
    result: activeSession.result,
    retryCatalog,
    values,
  };
}
