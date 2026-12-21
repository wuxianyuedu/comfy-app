import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import { debugBodyOf } from "~/lib/workshop/api-channel-shared";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import {
  relayDebugRow,
  workflowPreviewBody,
  type buildRequestBodies,
  type ChatParameters,
  type ModelTestInputMode,
  type ModelTestKind,
  type ModelTestValues,
  type TestCandidate,
} from "../model-test-config";
import { buildNativeWorkflowInputs } from "../model-test-native";

/** 「本地提交」行的派生本体（ISSUE #3995）：对话 / 本地工作流 / API 中继
 * 三条通道各给一行；工作流候选在封装后升级为带 workflowInputs 落点清单的
 * 实况行（submissionRow 由调用点覆盖本行）。纯派生，无 React。 */
export function deriveLocalPreviewRow(args: {
  buildBodies: (values: ModelTestValues) => ReturnType<typeof buildRequestBodies>;
  chatParameters: ChatParameters;
  inputMode: ModelTestInputMode;
  kind: ModelTestKind;
  mode: string;
  native: {
    io: WorkflowIOMap | null;
    seedModes: Record<string, string>;
    values: Record<string, unknown>;
  };
  selectedCandidate: TestCandidate | null;
  selectedModel: string;
  values: ModelTestValues;
}): ApiCallDebugRow | null {
  const {
    buildBodies,
    chatParameters,
    inputMode,
    kind,
    mode,
    native,
    selectedCandidate,
    selectedModel,
    values,
  } = args;
  if (selectedModel === "") {
    return null;
  }
  /* 对话测试（#4080）：本地提交行带模型与提示词，端点在生成后由响应行给出。 */
  if (kind === "chat") {
    return {
      body: debugBodyOf({
        kind: "chat",
        model: selectedModel,
        prompt: values.prompt?.trim() ?? "",
        systemPrompt: chatParameters.systemPrompt,
        temperature: chatParameters.temperature,
        topP: chatParameters.topP,
        maxTokens: chatParameters.maxTokens,
      }),
      durationMs: null,
      endpoint: "chat/completions",
      excerpt: null,
      ok: true,
      phase: "relay" as const,
      status: null,
    };
  }
  const workflow = selectedCandidate?.workflow;
  if (workflow !== undefined) {
    if (inputMode === "native") {
      const workflowInputs =
        native.io === null
          ? []
          : buildNativeWorkflowInputs(native.io, native.values, native.seedModes);
      return {
        body: debugBodyOf({
          kind,
          debug: true,
          workflow: workflow.name,
          mode,
          inputMode: "native",
          workflowInputs,
        }),
        durationMs: null,
        endpoint: "generate.generate（本地 ComfyUI）",
        excerpt: null,
        ok: true,
        phase: "relay" as const,
        status: null,
      };
    }
    return {
      body: debugBodyOf({
        kind,
        debug: true,
        workflow: workflow.name,
        mode,
        ...workflowPreviewBody(values),
      }),
      durationMs: null,
      endpoint: "generate.generate（本地 ComfyUI）",
      excerpt: null,
      ok: true,
      phase: "relay" as const,
      status: null,
    };
  }
  const { imageBody, videoBody } = buildBodies(values);
  return relayDebugRow(kind, imageBody ?? videoBody ?? {});
}
