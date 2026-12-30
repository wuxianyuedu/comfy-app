"use client";

import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { RouterInputs, RouterOutputs } from "~/trpc/react";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ModelTestRunInput } from "../model-test-runs";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";
import type { useReferenceImageGroup } from "./use-reference-image-group";
import { MODEL_TEST_TASK_LOG_LIMIT } from "./model-test-session";
import type { ModelTestSession } from "./model-test-session";
import type {
  buildRequestBodies,
  ChatParameters,
  contractTestRows,
  ModelTestInputMode,
  ModelTestInputRow,
  ModelTestKind,
  ModelTestValues,
  TestCandidate,
} from "../model-test-config";

/** 生成 / 取消动作的入参：主 hook 的状态与读数按引用传入。 */
export type ModelTestGenerateArgs = {
  /** 全量候选（含跨用途）：按会话键反解出的目标模型解析候选。 */
  allCandidates: ReadonlyArray<TestCandidate>;
  appendResponseRows: (key: string, rows: ReadonlyArray<ApiCallDebugRow>) => void;
  appendTaskLog: (key: string, entry: TaskLogEntry) => void;
  /** 请求体组装（唯一入口）：值由调用处显式给（生成可带表单值覆盖，相关记录）。 */
  buildBodies: (
    values: ModelTestValues,
    referenceImages?: Array<string>,
    target?: { kind: ModelTestKind; mode: string; model: string },
  ) => ReturnType<typeof buildRequestBodies>;
  chatParameters: ChatParameters;
  /** 对话测试：显式接收取消信号，取消会穿透 tRPC 到达上游请求。 */
  chatTest: (
    input: RouterInputs["llm"]["chatTest"],
    signal: AbortSignal,
  ) => Promise<RouterOutputs["llm"]["chatTest"]>;
  contract: Parameters<typeof contractTestRows>[0];
  /** 当前格已算出的实际请求行快照：生成结束时随运行记录一并保存，供「查看」恢复。 */
  getPreviewRows: (key: string) => Array<ApiCallDebugRow>;
  /** 当前输入方式：只有 native 时下面的工作流分支走原生 IO。 */
  inputMode: ModelTestInputMode;
  inputRows: ReadonlyArray<ModelTestInputRow>;
  kind: ModelTestKind;
  mode: string;
  /** 原生 IO 状态（io 未加载时为 null；值/seed 四态按当前会话格持有）。 */
  native: {
    io: WorkflowIOMap | null;
    seedModes: Record<string, string>;
    values: Record<string, unknown>;
  };
  onRunRecord: (run: ModelTestRunInput) => void;
  patchSession: (key: string, patch: Partial<ModelTestSession>) => void;
  referenceGroup: ReturnType<typeof useReferenceImageGroup>;
  selectedCandidate: TestCandidate | null;
  selectedModel: string;
  /** 每格自己的取消句柄登记（null = 注销）。 */
  setCancelController: (key: string, controller: AbortController | null) => void;
  values: ModelTestValues;
};

/* 一次生成的运行现场收集器：本地副本用于随运行记录保存，同时把同样的读数追加到
 * 当前格会话供界面实时展示（模块级工厂，把收集逻辑留在主 hook 之外避免函数超长）。 */
export function createRunCapture(
  sessionKey: string,
  appendResponseRows: (key: string, rows: ReadonlyArray<ApiCallDebugRow>) => void,
  appendTaskLog: (key: string, entry: TaskLogEntry) => void,
  getPreviewRows: (key: string) => Array<ApiCallDebugRow>,
) {
  const taskLogs: Array<TaskLogEntry> = [];
  const responseRows: Array<ApiCallDebugRow> = [];
  let submissionRow: ApiCallDebugRow | null = null;
  let taskId: string | null = null;
  return {
    collectResponseRows: (rows: ReadonlyArray<ApiCallDebugRow>) => {
      responseRows.push(...rows);
      appendResponseRows(sessionKey, rows);
    },
    collectTaskLog: (entry: TaskLogEntry) => {
      taskLogs.push(entry);
      appendTaskLog(sessionKey, entry);
    },
    setSubmissionRow: (row: ApiCallDebugRow) => {
      submissionRow = row;
    },
    setTaskId: (id: string) => {
      taskId = id;
    },
    snapshot: () => ({
      previewRows: [...getPreviewRows(sessionKey)],
      responseRows: [...responseRows],
      submissionRow,
      taskId,
      taskLogs: taskLogs.slice(-MODEL_TEST_TASK_LOG_LIMIT),
    }),
  };
}

/** 把 runAsyncAction 的结果落成运行记录状态：取消 / 失败 / 成功共用这一处判定。 */
export function finishRunRecord(
  record: (status: ModelTestRunInput["status"], error: string | null) => void,
  action: { detail: string; ok: boolean },
): void {
  record(
    action.ok ? "succeeded" : /取消|abort/i.test(action.detail) ? "cancelled" : "failed",
    action.ok ? null : action.detail,
  );
}
