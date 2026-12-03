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
  referenceGroup: { reset: () => void };
  setKindState: (kind: ModelTestKind) => void;
  setModeState: (mode: string) => void;
  setSelectedModel: (model: string) => void;
}): { restoreRun: (run: ModelTestRun) => void } {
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

  return { restoreRun };
}
