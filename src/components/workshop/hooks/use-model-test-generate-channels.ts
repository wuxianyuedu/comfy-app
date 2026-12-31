"use client";

// ── 测试模型 · 生成前准备与三条通道执行（从 use-model-test-generate 拆出）
// 校验 / 重置会话 / 实际调用（本地工作流、对话、图片与视频中继）都收在这里，
// 主 hook 只负责组装运行现场并把通道结果落成运行记录。

import { runAsyncAction } from "~/lib/async/async-action";
import { debugBodyOf } from "~/lib/workshop/api-channel-shared";
import {
  apiGenerateImage,
  apiSubmitVideo,
  pollVideoUntilDone,
  type WorkshopWorkflowOption,
} from "~/lib/workshop/generation-client";
import type { SeedMode } from "~/lib/workflow/seed-mode";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import type { ModelTestRunInput } from "../model-test-runs";
import type { ModelTestResult, ModelTestUsage } from "../model-test-result";
import type {
  ChatParameters,
  ModelTestInputMode,
  ModelTestInputRow,
  ModelTestKind,
  ModelTestValues,
  TestCandidate,
} from "../model-test-config";
import { missingRequiredLabels } from "./model-test-session";
import { runWorkflowCandidateTest } from "./model-test-workflow-run";
import type { createRunCapture, ModelTestGenerateArgs } from "./use-model-test-generate-parts";

type RunCapture = ReturnType<typeof createRunCapture>;

/** 一次生成通道写入的运行现场，运行记录落账时读取。 */
export type ModelTestRunOutcome = {
  endpoint: string | undefined;
  result: ModelTestResult;
  seedMeta: { actualSeed?: string | undefined; seedMode?: SeedMode | undefined };
  usage: ModelTestUsage | null;
};

type NativeArg = {
  io: WorkflowIOMap;
  seedModes: Record<string, string>;
  values: Record<string, unknown>;
};

/** 生成前校验并按当前格清空上一次的响应 / 日志 / 进度 / 产物。 */
export function prepareModelTestGenerate(args: {
  chatParameters: ChatParameters;
  chatParametersOverride?: ChatParameters | undefined;
  inputMode: ModelTestInputMode;
  inputRows: ReadonlyArray<ModelTestInputRow>;
  native: ModelTestGenerateArgs["native"];
  patchSession: ModelTestGenerateArgs["patchSession"];
  referenceGroupImages: Array<string>;
  referenceImagesOverride?: Array<string> | undefined;
  selectedCandidate: TestCandidate | null;
  sessionKey: string;
  values: ModelTestValues;
  valuesOverride?: ModelTestValues | undefined;
}): {
  effective: ModelTestValues;
  effectiveChatParameters: ChatParameters;
  nativeArg: NativeArg | null;
  nativeMode: boolean;
  prompt: string;
  referenceImages: Array<string>;
  startedAt: number;
  workflow: WorkshopWorkflowOption | undefined;
} | null {
  /* 表单值可被调用方覆盖（JSON 输入模式解析出的值在同一次点击里直接进生成，
   * 绕开「先 setState 再读旧闭包」的时序坑）。 */
  const effective = args.valuesOverride ?? args.values;
  const effectiveChatParameters = args.chatParametersOverride ?? args.chatParameters;
  const workflow = args.selectedCandidate?.workflow;
  const nativeMode = args.inputMode === "native" && workflow !== undefined;
  const nativeArg =
    nativeMode && args.native.io !== null
      ? { io: args.native.io, seedModes: args.native.seedModes, values: args.native.values }
      : null;
  if (nativeMode && nativeArg === null) {
    args.patchSession(args.sessionKey, { error: "工作流原生 IO 尚未加载完成，请稍候再试" });
    return null;
  }
  const referenceImages =
    args.referenceImagesOverride ??
    (args.referenceGroupImages.length > 0
      ? args.referenceGroupImages
      : effective.image?.trim()
        ? [effective.image.trim()]
        : []);
  const prompt = effective.prompt?.trim() ?? "";
  if (!nativeMode) {
    if (prompt === "") {
      args.patchSession(args.sessionKey, { error: "请填写提示词" });
      return null;
    }
    /* 必备口校验：契约标了必备、通道又承接得住的行，空着就拦下 —— 与
     * 「必备 / 可选」标识同一份读数，别让用户点生成才被上游打回。
     * 参考图行按数组判空。 */
    const missing = missingRequiredLabels(args.inputRows, effective, referenceImages.length);
    if (missing.length > 0) {
      args.patchSession(args.sessionKey, { error: `请填写必备输入：${missing.join("、")}` });
      return null;
    }
  }
  args.patchSession(args.sessionKey, {
    error: null,
    notice: null,
    result: null,
    responseRows: [],
    taskLogs: [],
    taskId: null,
    workflowProgress: null,
    submissionRow: null,
  });
  return {
    effective,
    effectiveChatParameters,
    nativeArg,
    nativeMode,
    prompt,
    referenceImages,
    startedAt: Date.now(),
    workflow,
  };
}

/** 把运行现场的当前读数落成一条运行记录。 */
export function createModelTestRunRecorder(args: {
  capture: RunCapture;
  effective: ModelTestValues;
  effectiveChatParameters: ChatParameters;
  kind: ModelTestKind;
  mode: string;
  nativeArg: NativeArg | null;
  nativeMode: boolean;
  onRunRecord: ModelTestGenerateArgs["onRunRecord"];
  outcome: ModelTestRunOutcome;
  referenceImages: Array<string>;
  selectedModel: string;
  sessionKey: string;
  startedAt: number;
}): (status: ModelTestRunInput["status"], error: string | null) => void {
  return (status, error) => {
    args.onRunRecord({
      ...args.outcome.seedMeta,
      ...args.capture.snapshot(),
      chatParameters: args.kind === "chat" ? args.effectiveChatParameters : undefined,
      durationMs: Date.now() - args.startedAt,
      ...(args.outcome.endpoint === undefined ? {} : { endpoint: args.outcome.endpoint }),
      error,
      kind: args.kind,
      mode: args.mode,
      model: args.selectedModel,
      referenceImages: args.referenceImages,
      result: args.outcome.result,
      sessionKey: args.sessionKey,
      startedAt: args.startedAt,
      status,
      usage: args.outcome.usage ?? undefined,
      values: args.nativeMode ? {} : args.effective,
      ...(args.nativeArg === null
        ? {}
        : {
            inputMode: "native" as const,
            nativeSeedModes: args.nativeArg.seedModes,
            nativeValues: args.nativeArg.values,
          }),
    });
  };
}

/** 本地工作流候选：走工坊本地 ComfyUI 通道（封装 → 入队 → SSE 观察）。 */
export async function runWorkflowGeneration(args: {
  capture: RunCapture;
  contractIds: ReadonlyArray<string> | undefined;
  effective: ModelTestValues;
  gateFor: (key: string) => { allow: (key: string) => boolean };
  kind: "image" | "video";
  mode: string;
  native: NativeArg | null;
  outcome: ModelTestRunOutcome;
  patchSession: ModelTestGenerateArgs["patchSession"];
  referenceImages: Array<string>;
  requiredInputKeys?: ReadonlyArray<string>;
  sessionKey: string;
  setCancelController: ModelTestGenerateArgs["setCancelController"];
  workflow: WorkshopWorkflowOption;
}): Promise<{ detail: string; ok: boolean }> {
  return runWorkflowCandidateTest({
    capture: args.capture,
    contractIds: args.contractIds,
    effective: args.effective,
    gateFor: args.gateFor,
    kind: args.kind,
    mode: args.mode,
    native: args.native,
    onResult: (res) => {
      args.outcome.result = { kind: res.kind, url: res.url };
      args.outcome.seedMeta.actualSeed = res.actualSeed;
      args.outcome.seedMeta.seedMode = res.seedMode;
    },
    patchSession: args.patchSession,
    referenceImages: args.referenceImages,
    ...(args.requiredInputKeys === undefined ? {} : { requiredInputKeys: args.requiredInputKeys }),
    sessionKey: args.sessionKey,
    setCancelController: args.setCancelController,
    workflow: args.workflow,
  });
}

/** 对话测试：请求走 LLM 补全而不是图片 / 视频中继，端点在服务端按所选模型解析。 */
export async function runChatGeneration(args: {
  capture: RunCapture;
  chatTest: ModelTestGenerateArgs["chatTest"];
  effectiveChatParameters: ChatParameters;
  outcome: ModelTestRunOutcome;
  patchSession: ModelTestGenerateArgs["patchSession"];
  prompt: string;
  selectedLocal: boolean;
  selectedModel: string;
  sessionKey: string;
  setCancelController: ModelTestGenerateArgs["setCancelController"];
}): Promise<{ detail: string; ok: boolean }> {
  const controller = new AbortController();
  args.setCancelController(args.sessionKey, controller);
  return runAsyncAction(
    async () => {
      try {
        const res = await args.chatTest(
          {
            name: args.selectedModel,
            local: args.selectedLocal,
            prompt: args.prompt,
            systemPrompt: args.effectiveChatParameters.systemPrompt,
            temperature: args.effectiveChatParameters.temperature,
            topP: args.effectiveChatParameters.topP,
            maxTokens: args.effectiveChatParameters.maxTokens,
          },
          controller.signal,
        );
        if (controller.signal.aborted) {
          throw new Error("已取消生成");
        }
        args.capture.collectResponseRows([
          {
            body: debugBodyOf({
              kind: "chat",
              model: res.model,
              prompt: args.prompt,
              systemPrompt: args.effectiveChatParameters.systemPrompt,
              temperature: args.effectiveChatParameters.temperature,
              topP: args.effectiveChatParameters.topP,
              maxTokens: args.effectiveChatParameters.maxTokens,
            }),
            durationMs: res.durationMs,
            endpoint: res.endpoint,
            excerpt: res.reply,
            ok: true,
            phase: "relay" as const,
            status: 200,
          },
        ]);
        args.outcome.endpoint = res.endpoint;
        const usage = res.usage === null ? null : { ...res.usage, firstTokenMs: res.firstTokenMs };
        args.outcome.usage = usage;
        const result: ModelTestResult = { kind: "chat", text: res.reply };
        args.outcome.result = result;
        args.patchSession(args.sessionKey, { result, usage });
        return { ok: true as const };
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error("已取消生成", { cause: error });
        }
        throw error;
      } finally {
        args.setCancelController(args.sessionKey, null);
      }
    },
    {
      report: (k, text) => {
        if (k === "err") {
          args.patchSession(args.sessionKey, { error: text });
        }
      },
      failureText: "生成失败",
    },
  );
}

/** 图片中继：一次性生成并回填结果。 */
export async function runRelayImageGeneration(args: {
  capture: RunCapture;
  imageBody: Parameters<typeof apiGenerateImage>[0];
  outcome: ModelTestRunOutcome;
  patchSession: ModelTestGenerateArgs["patchSession"];
  sessionKey: string;
  setCancelController: ModelTestGenerateArgs["setCancelController"];
}): Promise<{ detail: string; ok: boolean }> {
  const controller = new AbortController();
  args.setCancelController(args.sessionKey, controller);
  return runAsyncAction(
    async () => {
      try {
        const url = await apiGenerateImage(args.imageBody, {
          onDebug: (rows) => {
            args.capture.collectResponseRows(rows);
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          throw new Error("已取消生成");
        }
        const result: ModelTestResult = { kind: "image", url };
        args.outcome.result = result;
        args.patchSession(args.sessionKey, { result });
        return { ok: true as const };
      } finally {
        args.setCancelController(args.sessionKey, null);
      }
    },
    {
      report: (k, text) => {
        if (k === "err") {
          args.patchSession(args.sessionKey, { error: text });
        }
      },
      failureText: "生成失败",
    },
  );
}

/** 视频中继：同步返回 URL 直接落结果，否则轮询到完成。 */
export async function runRelayVideoGeneration(args: {
  capture: RunCapture;
  mode: string;
  model: string;
  outcome: ModelTestRunOutcome;
  patchSession: ModelTestGenerateArgs["patchSession"];
  sessionKey: string;
  setCancelController: ModelTestGenerateArgs["setCancelController"];
  videoBody: Parameters<typeof apiSubmitVideo>[0];
}): Promise<{ detail: string; ok: boolean }> {
  const controller = new AbortController();
  args.setCancelController(args.sessionKey, controller);
  return runAsyncAction(
    async () => {
      try {
        const submitted = await apiSubmitVideo(args.videoBody, {
          onDebug: (rows) => {
            args.capture.collectResponseRows(rows);
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          throw new Error("已取消生成");
        }
        if (submitted.url !== undefined && submitted.url !== "") {
          const result: ModelTestResult = { kind: "video", url: submitted.url };
          args.outcome.result = result;
          args.patchSession(args.sessionKey, { result });
          return { ok: true as const };
        }
        const taskId = submitted.remoteTaskId;
        if (taskId === undefined || taskId === "") {
          throw new Error("API 视频响应中未找到视频 URL 或任务 ID");
        }
        const finished = await pollVideoUntilDone({
          mode: args.mode,
          model: args.model,
          onDebug: (rows) => {
            args.capture.collectResponseRows(rows);
          },
          signal: controller.signal,
          taskId,
        });
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
        if (controller.signal.aborted) {
          throw new Error("已取消生成");
        }
        args.outcome.result = finished;
        args.patchSession(args.sessionKey, { result: finished });
        return { ok: true as const };
      } finally {
        args.setCancelController(args.sessionKey, null);
      }
    },
    {
      report: (k, text) => {
        if (k === "err") {
          args.patchSession(args.sessionKey, { error: text });
        }
      },
      failureText: "生成失败",
    },
  );
}
