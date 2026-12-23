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

import type { ChatParameters, ModelTestValues } from "../model-test-config";

export type { ModelTestGenerateArgs } from "./use-model-test-generate-parts";

export type { ModelTestResult };
export { emptyModelTestSession, type ModelTestSession } from "./model-test-session";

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
  const selectedLocal = selectedCandidate?.local ?? false;
  /* 每格同步重入 + SSE 进度节流收在 useModelTestGates。 */
  const { gateFor, lockFor } = useModelTestGates();

  const runGenerate = useCallback(
    async (
      sessionKey: string,
      valuesOverride?: ModelTestValues,
      referenceImagesOverride?: Array<string>,
      chatParametersOverride?: ChatParameters,
    ) => {
      const prepared = prepareModelTestGenerate({
        chatParameters,
        chatParametersOverride,
        inputMode,
        inputRows,
        native,
        patchSession,
        referenceGroupImages: referenceGroup.images,
        referenceImagesOverride,
        selectedCandidate,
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
        kind,
        mode,
        nativeArg,
        nativeMode,
        onRunRecord,
        outcome,
        referenceImages,
        selectedModel,
        sessionKey,
        startedAt,
      });
      /* 工作流候选走工坊本地 ComfyUI 通道（封装 → 入队 → SSE 观察），不走
       * 图片 / 视频的 API 中继；原生 IO 模式直接按 workflowIO 表单值组装
       * workflowInputs，不经封装映射。 */
      if (workflow !== undefined && kind !== "chat") {
        const action = await runWorkflowGeneration({
          capture,
          contractIds: contract?.inputs,
          effective,
          gateFor,
          kind,
          mode,
          native: nativeArg,
          outcome,
          patchSession,
          referenceImages,
          sessionKey,
          setCancelController,
          workflow,
        });
        finishRunRecord(record, action);
        return;
      }
      if (kind === "chat") {
        const action = await runChatGeneration({
          capture,
          chatTest,
          effectiveChatParameters,
          outcome,
          patchSession,
          prompt,
          selectedLocal,
          selectedModel,
          sessionKey,
          setCancelController,
        });
        finishRunRecord(record, action);
        return;
      }
      const { imageBody, videoBody } = buildBodies(effective, referenceImages);
      if (imageBody !== null) {
        const action = await runRelayImageGeneration({
          capture,
          imageBody,
          outcome,
          patchSession,
          sessionKey,
          setCancelController,
        });
        finishRunRecord(record, action);
        return;
      }
      if (videoBody !== null) {
        const action = await runRelayVideoGeneration({
          capture,
          mode,
          model: selectedModel,
          outcome,
          patchSession,
          sessionKey,
          setCancelController,
          videoBody,
        });
        finishRunRecord(record, action);
        return;
      }
      patchSession(sessionKey, { error: "未知的生成用途" });
    },
    [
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
      selectedLocal,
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
    selectedModel,
  });
  return { generate };
}
