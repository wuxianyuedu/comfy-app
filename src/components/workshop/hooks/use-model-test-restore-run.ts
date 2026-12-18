"use client";

// ── 测试模型 · 运行记录「按此参数重跑」的恢复层（#5715）──────────────────
// 重跑**不再直接复投**：把该次运行的用途 / 模式 / 模型 / 参数恢复到表单，
// 由用户确认后自己点「生成」。参考图不静默携带（与历史页重试同一安全口径：
// 旧图跟随重跑不是用户此刻的意图），在恢复提示里明说。
// 从 useModelTest 拆出（§12.13：主 hook 越过文件长度硬闸，按职责拆子 hook）。

import { useCallback } from "react";

import type { ModelTestRun } from "../model-test-runs";
import type { ModelTestSession } from "./use-model-test-generate";
import type { ModelTestKind } from "../model-test-config";

export function useModelTestRestoreRun(args: {
  dropReprintPrefill: () => void;
  patchSession: (key: string, patch: Partial<ModelTestSession>) => void;
  referenceGroup: { replaceAll: (urls: Array<string>) => void; reset: () => void };
  setKindState: (kind: ModelTestKind) => void;
  setModeState: (mode: string) => void;
  setSelectedModel: (model: string) => void;
}): { restoreRun: (run: ModelTestRun) => void; viewRun: (run: ModelTestRun) => void } {
  const {
    dropReprintPrefill,
    patchSession,
    referenceGroup,
    setKindState,
    setModeState,
    setSelectedModel,
  } = args;

  const restoreRun = useCallback(
    (run: ModelTestRun) => {
      /* 先摆三态再写参数：会话键与运行记录一致，写进去就是当前格可见的值。
       * 参考图组清空（不静默带旧图）；历史页的预填层让位。 */
      setKindState(run.kind);
      setSelectedModel(run.model);
      setModeState(run.mode);
      referenceGroup.reset();
      dropReprintPrefill();
      patchSession(run.sessionKey, {
        error: null,
        notice: {
          kind: "ok",
          text: "参数已恢复到表单；参考图未自动带入，确认后点「生成 / 发送」才会真正重跑",
        },
        values: run.values,
        /* 对话参数同属「这次运行的参数」（#5720 起随运行记录保存）：有就恢复，
         * 老记录没有则保留当前格的值。 */
        ...(run.chatParameters === undefined ? {} : { chatParameters: run.chatParameters }),
      });
    },
    [
      dropReprintPrefill,
      patchSession,
      referenceGroup,
      setKindState,
      setModeState,
      setSelectedModel,
    ],
  );

  /* 「查看该次运行」：与「按此参数重跑」不同，它把该次运行的**结束状态**整份
   * 摆到界面上 —— 用途 / 模式 / 模型 / 参数 / 参考图 / 产物 / 成败，以及该次运行的
   * 执行日志与请求 / 响应现场，且**不发起新生成**。参考图这里刻意带回（查看语义 =
   * 复刻当时输入，与重跑的「不静默带旧图」相反）。落库会话键与运行记录一致，切三态后
   * 当前格即指向它，右栏产物 / 中栏表单随之显示。旧记录没有日志 / 请求响应字段时按空
   * 恢复（不残留当前会话里别的运行现场）。 */
  const viewRun = useCallback(
    (run: ModelTestRun) => {
      setKindState(run.kind);
      setSelectedModel(run.model);
      setModeState(run.mode);
      referenceGroup.replaceAll(run.referenceImages);
      dropReprintPrefill();
      patchSession(run.sessionKey, {
        error: run.status === "succeeded" ? null : run.error,
        generating: false,
        generatingSince: null,
        notice: {
          kind: "ok",
          text: "已载入该次运行的参数、参考图、产物、日志与请求/响应（查看，不会自动重新生成）",
        },
        previewRows: Array.isArray(run.previewRows) ? run.previewRows : [],
        responseRows: Array.isArray(run.responseRows) ? run.responseRows : [],
        result: run.result,
        submissionRow: run.submissionRow ?? null,
        taskId: run.taskId ?? null,
        taskLogs: Array.isArray(run.taskLogs) ? run.taskLogs : [],
        usage: run.usage ?? null,
        values: run.values,
        workflowProgress: null,
        ...(run.chatParameters === undefined ? {} : { chatParameters: run.chatParameters }),
      });
    },
    [
      dropReprintPrefill,
      patchSession,
      referenceGroup,
      setKindState,
      setModeState,
      setSelectedModel,
    ],
  );

  return { restoreRun, viewRun };
}
