"use client";

// ── 「测试模型能力」生成动作──────────────────────────────────────────────
// 运行态按「用途 + 模式 + 模型」一格一份（ModelTestSession）：
// 状态 / 请求读数 / 执行日志 / 产物互相隔离，切走再切回各看各的，不同模型
// 可以同时测试（锁与取消句柄都按格各一把）。三条通道：对话、
// 本地工作流、图片视频中继。状态更新器仍归主 hook 持有，
// 这里只编排。

import { useCallback } from "react";

import type { ModelTestResult } from "../model-test-result";
import { createRunCapture, finishRunRecord } from "./use-model-test-generate-parts";
import type { ModelTestGenerateArgs } from "./use-model-test-generate-parts";
import { useModelTestGates } from "./use-model-test-gates";
import { useModelTestGenerateGate } from "./use-model-test-generate-gate";
import {
  createModelTestRunRecorder,
  prepareModelTestGenerate,
  runChatGeneration,
  runRelayImageGeneration,
  runRelayVideoGeneration,
  runWorkflowGeneration,
  type ModelTestRunOutcome,
} from "./use-model-test-generate-channels";

import {
  candidateValue,
  parseModelTestSessionKey,
  type ChatParameters,
  type ModelTestKind,
  type ModelTestValues,
} from "../model-test-config";

export type { ModelTestGenerateArgs } from "./use-model-test-generate-parts";

export type { ModelTestResult };
export { emptyModelTestSession, type ModelTestSession } from "./model-test-session";

type RunCaptureHandle = ReturnType<typeof createRunCapture>;
type RunRecorder = ReturnType<typeof createModelTestRunRecorder>;
type PreparedGeneration = NonNullable<ReturnType<typeof prepareModelTestGenerate>>;

async function dispatchPreparedGeneration(input: {
  buildBodies: ModelTestGenerateArgs["buildBodies"];
  capture: RunCaptureHandle;
  chatTest: ModelTestGenerateArgs["chatTest"];
  contractIds: ReadonlyArray<string> | undefined;
  effective: ModelTestValues;
  effectiveChatParameters: ChatParameters;
  gateFor: ReturnType<typeof useModelTestGates>["gateFor"];
  inputRows: ModelTestGenerateArgs["inputRows"];
  kind: ModelTestKind;
  mode: string;
  nativeArg: PreparedGeneration["nativeArg"];
  outcome: ModelTestRunOutcome;
  patchSession: ModelTestGenerateArgs["patchSession"];
  prompt: string;
  record: RunRecorder;
  referenceImages: Array<string>;
  selectedLocal: boolean;
  selectedModel: string;
  sessionKey: string;
  setCancelController: ModelTestGenerateArgs["setCancelController"];
  workflow: PreparedGeneration["workflow"];
}): Promise<void> {
  if (input.workflow !== undefined && input.kind !== "chat") {
    const requiredInputKeys = input.inputRows.flatMap((row) =>
      row.required && !row.disabled && row.valueKey !== null ? [row.valueKey] : [],
    );
    const action = await runWorkflowGeneration({
      capture: input.capture,
      contractIds: input.contractIds,
      effective: input.effective,
      gateFor: input.gateFor,
      kind: input.kind,
      mode: input.mode,
      native: input.nativeArg,
      outcome: input.outcome,
      patchSession: input.patchSession,
      referenceImages: input.referenceImages,
      requiredInputKeys,
      sessionKey: input.sessionKey,
      setCancelController: input.setCancelController,
      workflow: input.workflow,
    });
    finishRunRecord(input.record, action);
    return;
  }
  if (input.kind === "chat") {
    const action = await runChatGeneration({
      capture: input.capture,
      chatTest: input.chatTest,
      effectiveChatParameters: input.effectiveChatParameters,
      outcome: input.outcome,
      patchSession: input.patchSession,
      prompt: input.prompt,
      selectedLocal: input.selectedLocal,
      selectedModel: input.selectedModel,
      sessionKey: input.sessionKey,
      setCancelController: input.setCancelController,
    });
    finishRunRecord(input.record, action);
    return;
  }
  const { imageBody, videoBody } = input.buildBodies(input.effective, input.referenceImages, {
    kind: input.kind,
    mode: input.mode,
    model: input.selectedModel,
  });
  if (imageBody !== null) {
    const action = await runRelayImageGeneration({
      capture: input.capture,
      imageBody,
      outcome: input.outcome,
      patchSession: input.patchSession,
      sessionKey: input.sessionKey,
      setCancelController: input.setCancelController,
    });
    finishRunRecord(input.record, action);
    return;
  }
  if (videoBody !== null) {
    const action = await runRelayVideoGeneration({
      capture: input.capture,
      mode: input.mode,
      model: input.selectedModel,
      outcome: input.outcome,
      patchSession: input.patchSession,
      sessionKey: input.sessionKey,
      setCancelController: input.setCancelController,
      videoBody,
    });
    finishRunRecord(input.record, action);
    return;
  }
  input.patchSession(input.sessionKey, { error: "未知的生成用途" });
}

export function useModelTestGenerate(args: ModelTestGenerateArgs): {
  /** `valuesOverride`（JSON 输入模式解析出的表单值）：生成读的是本次渲染的
   *  表单闭包，粘贴后同一次点击里直接生成会拿到旧值，所以覆盖值显式随调用给。 */
  generate: (
    sessionKey: string,
    valuesOverride?: ModelTestValues,
    referenceImagesOverride?: Array<string>,
    chatParametersOverride?: ChatParameters,
  ) => Promise<void>;
} {
  const {
    allCandidates,
    buildBodies,
    chatParameters,
    chatTest,
    contract,
    getPreviewRows,
    inputMode,
    inputRows,
    kind,
    mode,
    native,
    onRunRecord,
    referenceGroup,
    selectedCandidate,
    selectedModel,
    patchSession,
    appendResponseRows,
    appendTaskLog,
    setCancelController,
    values,
  } = args;
  /* 被测候选的来源：本地 Ollama 走设置里配置的本地服务；远端按名解析。 */
  /* 每格同步重入 + SSE 进度节流收在 useModelTestGates。 */
  const { gateFor, lockFor } = useModelTestGates();

  const runGenerate = useCallback(
    async (
      sessionKey: string,
      valuesOverride?: ModelTestValues,
      referenceImagesOverride?: Array<string>,
      chatParametersOverride?: ChatParameters,
    ) => {
      const parsedTarget = parseModelTestSessionKey(sessionKey);
      const targetKind = parsedTarget?.kind ?? kind;
      const targetMode = parsedTarget === null ? mode : parsedTarget.mode;
      const targetModel = parsedTarget?.model ?? selectedModel;
      const targetCandidate =
        allCandidates.find((c) => candidateValue(c) === targetModel) ??
        (targetModel === selectedModel && targetKind === kind && targetMode === mode
          ? selectedCandidate
          : null);
      const targetLocal = targetCandidate?.local ?? false;
      const prepared = prepareModelTestGenerate({
        chatParameters,
        chatParametersOverride,
        inputMode,
        inputRows,
        native,
        patchSession,
        referenceGroupImages: referenceGroup.images,
        referenceImagesOverride,
        selectedCandidate: targetCandidate,
        sessionKey,
        values,
        valuesOverride,
      });
      if (prepared === null) {
        return;
      }
      const {
        effective,
        effectiveChatParameters,
        nativeArg,
        nativeMode,
        prompt,
        referenceImages,
        startedAt,
        workflow,
      } = prepared;
      const capture = createRunCapture(
        sessionKey,
        appendResponseRows,
        appendTaskLog,
        getPreviewRows,
      );
      const outcome: ModelTestRunOutcome = {
        endpoint: undefined,
        result: null,
        seedMeta: {},
        usage: null,
      };
      const record = createModelTestRunRecorder({
        capture,
        effective,
        effectiveChatParameters,
        kind: targetKind,
        mode: targetMode,
        nativeArg,
        nativeMode,
        onRunRecord,
        outcome,
        referenceImages,
        selectedModel: targetModel,
        sessionKey,
        startedAt,
      });
      /* 工作流候选走工坊本地 ComfyUI 通道（封装 → 入队 → SSE 观察），不走
       * 图片 / 视频的 API 中继；原生 IO 模式直接按 workflowIO 表单值组装
       * workflowInputs，不经封装映射。 */
      await dispatchPreparedGeneration({
        buildBodies,
        capture,
        chatTest,
        contractIds: contract?.inputs,
        effective,
        effectiveChatParameters,
        gateFor,
        inputRows,
        kind: targetKind,
        mode: targetMode,
        nativeArg,
        outcome,
        patchSession,
        prompt,
        record,
        referenceImages,
        selectedLocal: targetLocal,
        selectedModel: targetModel,
        sessionKey,
        setCancelController,
        workflow,
      });
    },
    [
      allCandidates,
      appendResponseRows,
      appendTaskLog,
      buildBodies,
      chatParameters,
      chatTest,
      contract,
      gateFor,
      getPreviewRows,
      inputMode,
      inputRows,
      kind,
      mode,
      native,
      onRunRecord,
      patchSession,
      referenceGroup.images,
      selectedCandidate,
      selectedModel,
      setCancelController,
      values,
    ],
  );
  /* 生成入口（同一时刻只跑一件）：每格一把同步闸门，忙碌位随格走（复位在
   * finally）。 */
  const { generate } = useModelTestGenerateGate({
    lockFor,
    patchSession,
    runGenerate,
  });
  return { generate };
}
