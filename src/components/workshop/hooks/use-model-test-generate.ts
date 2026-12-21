"use client";

// ── 「测试模型能力」生成动作（#3590 / #4080）──────────────────────────────
// 从 use-model-test 拆出（§12.13：useModelTest 越过函数长度硬闸）。
// 运行态按「用途 + 模式 + 模型」一格一份（ModelTestSession，#4080 评论 12）：
// 状态 / 请求读数 / 执行日志 / 产物互相隔离，切走再切回各看各的，不同模型
// 可以同时测试（锁与取消句柄都按格各一把）。三条通道：对话（#4080）、
// 本地工作流（#4080 评论 4）、图片视频中继。状态更新器仍归主 hook 持有，
// 这里只编排。

import { useCallback } from "react";

import { runAsyncAction } from "~/lib/async-action";
import { debugBodyOf } from "~/lib/workshop/api-channel-shared";
import type { SeedMode } from "~/lib/workflow/seed-mode";
import type { ModelTestRunInput } from "../model-test-runs";
import type { ModelTestResult, ModelTestUsage } from "../model-test-result";
import { useModelTestGates } from "./use-model-test-gates";
import {
  apiGenerateImage,
  apiSubmitVideo,
  pollVideoUntilDone,
} from "~/lib/workshop/generation-client";

import { runWorkflowCandidateTest } from "./model-test-workflow-run";
import { missingRequiredLabels } from "./model-test-session";

import type { ChatParameters, ModelTestValues } from "../model-test-config";
import { createRunCapture, finishRunRecord } from "./use-model-test-generate-parts";
import type { ModelTestGenerateArgs } from "./use-model-test-generate-parts";

export type { ModelTestGenerateArgs } from "./use-model-test-generate-parts";

export type { ModelTestResult };
export { emptyModelTestSession, type ModelTestSession } from "./model-test-session";

export function useModelTestGenerate(args: ModelTestGenerateArgs): {
  /** `valuesOverride`（ISSUE #4769）：JSON 输入模式解析出的表单值 —— 生成读
   *  的是本次渲染的表单闭包，粘贴后同一次点击里直接生成会拿到旧值，所以
   *  覆盖值显式随调用给。 */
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
  /* 被测候选的来源（#4080）：本地 Ollama 走设置里配置的本地服务；远端按名解析。 */
  const selectedLocal = selectedCandidate?.local ?? false;
  /* 每格同步重入 + SSE 进度节流收在 useModelTestGates（P64 / P65）。 */
  const { gateFor, lockFor } = useModelTestGates();

  const runGenerate = useCallback(
    async (
      sessionKey: string,
      valuesOverride?: ModelTestValues,
      referenceImagesOverride?: Array<string>,
      chatParametersOverride?: ChatParameters,
    ) => {
      /* 表单值可被调用方覆盖（ISSUE #4769：JSON 输入模式解析出的值在同一次
       * 点击里直接进生成，绕开「先 setState 再读旧闭包」的时序坑）。 */
      const effective = valuesOverride ?? values;
      const effectiveChatParameters = chatParametersOverride ?? chatParameters;
      const workflow = selectedCandidate?.workflow;
      const nativeMode = inputMode === "native" && workflow !== undefined;
      const nativeArg =
        nativeMode && native.io !== null
          ? { io: native.io, seedModes: native.seedModes, values: native.values }
          : null;
      if (nativeMode && nativeArg === null) {
        patchSession(sessionKey, { error: "工作流原生 IO 尚未加载完成，请稍候再试" });
        return;
      }
      const referenceImages =
        referenceImagesOverride ??
        (referenceGroup.images.length > 0
          ? referenceGroup.images
          : effective.image?.trim()
            ? [effective.image.trim()]
            : []);
      const prompt = effective.prompt?.trim() ?? "";
      if (!nativeMode) {
        if (prompt === "") {
          patchSession(sessionKey, { error: "请填写提示词" });
          return;
        }
        /* 必备口校验（ISSUE #3778）：契约标了必备、通道又承接得住的行，空着就
         * 拦下 —— 与「必备 / 可选」标识同一份读数，别让用户点生成才被上游打回。
         * 参考图行（#3949 需求 6/7）按数组判空。 */
        const missing = missingRequiredLabels(inputRows, effective, referenceImages.length);
        if (missing.length > 0) {
          patchSession(sessionKey, { error: `请填写必备输入：${missing.join("、")}` });
          return;
        }
      }
      /* 新一轮测试：清掉这一格上一次的响应 / 日志 / 进度 / 产物。 */
      patchSession(sessionKey, {
        error: null,
        notice: null,
        result: null,
        responseRows: [],
        taskLogs: [],
        taskId: null,
        workflowProgress: null,
        submissionRow: null,
      });
      const startedAt = Date.now();
      let runResult: ModelTestResult = null;
      let runUsage: ModelTestUsage | null = null;
      let endpoint: string | undefined;
      const seedMeta: { actualSeed?: string; seedMode?: SeedMode } = {};
      const capture = createRunCapture(
        sessionKey,
        appendResponseRows,
        appendTaskLog,
        getPreviewRows,
      );
      const record = (status: ModelTestRunInput["status"], error: string | null) => {
        onRunRecord({
          ...seedMeta,
          ...capture.snapshot(),
          chatParameters: kind === "chat" ? effectiveChatParameters : undefined,
          durationMs: Date.now() - startedAt,
          endpoint,
          error,
          kind,
          mode,
          model: selectedModel,
          referenceImages,
          result: runResult,
          sessionKey,
          startedAt,
          status,
          usage: runUsage ?? undefined,
          values: nativeMode ? {} : effective,
          ...(nativeArg === null
            ? {}
            : {
                inputMode: "native" as const,
                nativeSeedModes: nativeArg.seedModes,
                nativeValues: nativeArg.values,
              }),
        });
      };
      /* 工作流候选（#4080 评论 4）：走工坊本地 ComfyUI 通道（封装 → 入队 →
       * SSE 观察），不走图片/视频的 API 中继；原生 IO 模式直接按 workflowIO 表单值
       * 组装 workflowInputs，不经封装映射。 */
      if (workflow !== undefined && kind !== "chat") {
        const action = await runWorkflowCandidateTest({
          capture,
          contractIds: contract?.inputs,
          effective,
          gateFor,
          kind,
          mode,
          native: nativeArg,
          onResult: (res) => {
            runResult = { kind: res.kind, url: res.url };
            seedMeta.actualSeed = res.actualSeed;
            seedMeta.seedMode = res.seedMode;
          },
          patchSession,
          referenceImages,
          sessionKey,
          setCancelController,
          workflow,
        });
        finishRunRecord(record, action);
        return;
      }
      /* 对话测试（#4080）：请求走 LLM 补全而不是图片/视频中继，端点在服务端
       * 按所选模型解析。 */
      if (kind === "chat") {
        const controller = new AbortController();
        setCancelController(sessionKey, controller);
        const action = await runAsyncAction(
          async () => {
            try {
              const res = await chatTest(
                {
                  name: selectedModel,
                  local: selectedLocal,
                  prompt,
                  systemPrompt: effectiveChatParameters.systemPrompt,
                  temperature: effectiveChatParameters.temperature,
                  topP: effectiveChatParameters.topP,
                  maxTokens: effectiveChatParameters.maxTokens,
                },
                controller.signal,
              );
              if (controller.signal.aborted) {
                throw new Error("已取消生成");
              }
              capture.collectResponseRows([
                {
                  body: debugBodyOf({
                    kind: "chat",
                    model: res.model,
                    prompt,
                    systemPrompt: effectiveChatParameters.systemPrompt,
                    temperature: effectiveChatParameters.temperature,
                    topP: effectiveChatParameters.topP,
                    maxTokens: effectiveChatParameters.maxTokens,
                  }),
                  durationMs: res.durationMs,
                  endpoint: res.endpoint,
                  excerpt: res.reply,
                  ok: true,
                  phase: "relay" as const,
                  status: 200,
                },
              ]);
              endpoint = res.endpoint;
              runUsage =
                res.usage === null ? null : { ...res.usage, firstTokenMs: res.firstTokenMs };
              runResult = { kind: "chat", text: res.reply };
              patchSession(sessionKey, { result: runResult, usage: runUsage });
              return { ok: true as const };
            } catch (error) {
              if (controller.signal.aborted) {
                throw new Error("已取消生成", { cause: error });
              }
              throw error;
            } finally {
              setCancelController(sessionKey, null);
            }
          },
          {
            report: (k, text) => {
              if (k === "err") {
                patchSession(sessionKey, { error: text });
              }
            },
            failureText: "生成失败",
          },
        );
        finishRunRecord(record, action);
        return;
      }
      const { imageBody, videoBody } = buildBodies(effective, referenceImages);
      if (imageBody !== null) {
        const controller = new AbortController();
        setCancelController(sessionKey, controller);
        const action = await runAsyncAction(
          async () => {
            try {
              const url = await apiGenerateImage(imageBody, {
                onDebug: (rows) => {
                  capture.collectResponseRows(rows);
                },
                signal: controller.signal,
              });
              if (controller.signal.aborted) {
                throw new Error("已取消生成");
              }
              runResult = { kind: "image", url };
              patchSession(sessionKey, { result: runResult });
              return { ok: true as const };
            } finally {
              setCancelController(sessionKey, null);
            }
          },
          {
            report: (k, text) => {
              if (k === "err") {
                patchSession(sessionKey, { error: text });
              }
            },
            failureText: "生成失败",
          },
        );
        finishRunRecord(record, action);
        return;
      }
      if (videoBody !== null) {
        const controller = new AbortController();
        setCancelController(sessionKey, controller);
        const action = await runAsyncAction(
          async () => {
            try {
              const submitted = await apiSubmitVideo(videoBody, {
                onDebug: (rows) => {
                  capture.collectResponseRows(rows);
                },
                signal: controller.signal,
              });
              if (controller.signal.aborted) {
                throw new Error("已取消生成");
              }
              if (submitted.url !== undefined && submitted.url !== "") {
                runResult = { kind: "video", url: submitted.url };
                patchSession(sessionKey, { result: runResult });
                return { ok: true as const };
              }
              const taskId = submitted.remoteTaskId;
              if (taskId === undefined || taskId === "") {
                throw new Error("API 视频响应中未找到视频 URL 或任务 ID");
              }
              const finished = await pollVideoUntilDone({
                mode,
                model: selectedModel,
                onDebug: (rows) => {
                  capture.collectResponseRows(rows);
                },
                signal: controller.signal,
                taskId,
              });
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
              if (controller.signal.aborted) {
                throw new Error("已取消生成");
              }
              runResult = finished;
              patchSession(sessionKey, { result: runResult });
              return { ok: true as const };
            } finally {
              setCancelController(sessionKey, null);
            }
          },
          {
            report: (k, text) => {
              if (k === "err") {
                patchSession(sessionKey, { error: text });
              }
            },
            failureText: "生成失败",
          },
        );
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
  /* 生成入口（P64「同一时刻只跑一件」）：每格一把同步闸门 —— 忙碌位是
   * useState，同一事件循环里读不到刚写入的值，双击会跑两遍；不同格互不拦，
   * 可同时测试多个模型（#4080 评论 12）。忙碌位随格走（P65：复位在 finally）。 */
  const generate = useCallback(
    async (
      sessionKey: string,
      valuesOverride?: ModelTestValues,
      referenceImagesOverride?: Array<string>,
      chatParametersOverride?: ChatParameters,
    ) => {
      if (selectedModel === "") {
        return;
      }
      const lock = lockFor(sessionKey);
      if (!lock.tryEnter()) {
        return;
      }
      try {
        patchSession(sessionKey, { generating: true, generatingSince: Date.now() });
        await runGenerate(
          sessionKey,
          valuesOverride,
          referenceImagesOverride,
          chatParametersOverride,
        );
      } finally {
        patchSession(sessionKey, { generating: false, generatingSince: null });
        lock.exit();
      }
    },
    [lockFor, patchSession, runGenerate, selectedModel],
  );
  return { generate };
}
