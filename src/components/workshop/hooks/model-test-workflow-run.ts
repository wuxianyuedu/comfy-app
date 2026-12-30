"use client";

// ── 测试模型 · 本地工作流候选的单次生成编排（从 use-model-test-generate 拆出）
// 负责 AbortController 生命周期、runWorkflowModelTest 回调接线与 runAsyncAction
// 的错误反馈；统一输入与原生 IO 共用这一条本地 ComfyUI 通道。

import { runAsyncAction } from "~/lib/async/async-action";
import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import type { ModelTestValues } from "../model-test-config";
import { runWorkflowModelTest, type WorkflowTestResult } from "./workflow-model-test";
import type { createRunCapture } from "./use-model-test-generate-parts";
import type { ModelTestSession } from "./model-test-session";

export async function runWorkflowCandidateTest(args: {
  capture: ReturnType<typeof createRunCapture>;
  contractIds?: ReadonlyArray<string> | undefined;
  effective: ModelTestValues;
  gateFor: (key: string) => { allow: (key: string) => boolean };
  kind: "image" | "video";
  mode: string;
  native: {
    io: WorkflowIOMap;
    seedModes: Record<string, string>;
    values: Record<string, unknown>;
  } | null;
  onResult: (res: WorkflowTestResult) => void;
  patchSession: (key: string, patch: Partial<ModelTestSession>) => void;
  referenceImages: Array<string>;
  requiredInputKeys?: ReadonlyArray<string>;
  sessionKey: string;
  setCancelController: (key: string, controller: AbortController | null) => void;
  workflow: WorkshopWorkflowOption;
}): Promise<{ detail: string; ok: boolean }> {
  const firstFrameRaw = args.effective["first-frame"]?.trim();
  const controller = new AbortController();
  args.setCancelController(args.sessionKey, controller);
  return runAsyncAction(
    async () => {
      try {
        const firstFrameDataUrl = firstFrameRaw === "" ? undefined : firstFrameRaw;
        const res = await runWorkflowModelTest({
          ...(args.contractIds === undefined ? {} : { contractIds: args.contractIds }),
          ...(firstFrameDataUrl === undefined ? {} : { firstFrameDataUrl }),
          kind: args.kind,
          mode: args.mode,
          ...(args.native === null ? {} : { native: args.native }),
          onDebug: (rows) => {
            args.capture.collectResponseRows(rows);
          },
          onLog: (entry) => {
            args.capture.collectTaskLog(entry);
          },
          onTaskId: (taskId) => {
            args.capture.setTaskId(taskId);
            args.patchSession(args.sessionKey, { taskId });
          },
          onNotice: (text) => {
            args.patchSession(args.sessionKey, { notice: { kind: "err", text } });
          },
          onSubmissionRow: (row) => {
            args.capture.setSubmissionRow(row);
            args.patchSession(args.sessionKey, { submissionRow: row });
          },
          onProgress: (progress) => {
            if (!args.gateFor(args.sessionKey).allow(args.sessionKey)) {
              return;
            }
            args.patchSession(args.sessionKey, { workflowProgress: progress });
          },
          referenceImages: args.referenceImages,
          ...(args.requiredInputKeys === undefined
            ? {}
            : { requiredInputKeys: args.requiredInputKeys }),
          signal: controller.signal,
          values: args.effective,
          workflow: args.workflow,
        });
        args.onResult(res);
        args.patchSession(args.sessionKey, { result: { kind: res.kind, url: res.url } });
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
