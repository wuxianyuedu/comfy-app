"use client";

// ── 测试模型 · 「本地提交」预览行的派生接线（从 useModelTest 拆出）────────
// 与点生成那一步共用 deriveLocalPreviewRow（纯函数），按当前输入方式选择
// 统一输入 / 原生 IO 的提交体；两端各拼一套必然漂移。

import { useMemo } from "react";

import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import type {
  buildRequestBodies,
  ChatParameters,
  ModelTestInputMode,
  ModelTestKind,
  ModelTestValues,
  TestCandidate,
} from "../model-test-config";
import { deriveLocalPreviewRow } from "./model-test-preview";

export function useModelTestPreviewRow(args: {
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
  return useMemo(
    () =>
      deriveLocalPreviewRow({
        buildBodies,
        chatParameters,
        inputMode,
        kind,
        mode,
        native,
        selectedCandidate,
        selectedModel,
        values,
      }),
    [
      buildBodies,
      chatParameters,
      inputMode,
      kind,
      mode,
      native,
      selectedCandidate,
      selectedModel,
      values,
    ],
  );
}
