"use client";

// ── 测试模型 · 工作流原生 IO 的输入方式与会话状态 ─────────────────────────
// 从 useModelTest 拆出（文件行数约束）：输入方式三选一 + 原生 IO 表单值的
// 按模式播种 / 写入 + seed 四态覆盖；只有本地工作流候选能进 native 档。

import { useCallback, useEffect, useMemo } from "react";

import { defaultInputValues } from "~/components/studio/workflow/workflow-io";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import type { ModelTestInputMode, TestCandidate } from "../model-test-config";
import { seedModesForNativeIO } from "../model-test-native";
import type { ModelTestSession } from "./use-model-test-generate";
import type { ModelTestSessionPatch } from "./use-model-test-session";

export function useModelTestNativeIo(args: {
  activeKeyRef: { current: string };
  activeSession: ModelTestSession;
  mode: string;
  patchSession: (key: string, patch: ModelTestSessionPatch) => void;
  selectedCandidate: TestCandidate | null;
  workflowIO: WorkflowIOMap | null;
}): {
  inputMode: ModelTestInputMode;
  nativeSeedModes: Record<string, string>;
  nativeState: {
    io: WorkflowIOMap | null;
    seedModes: Record<string, string>;
    values: Record<string, unknown>;
  };
  nativeValues: Record<string, unknown>;
  setInputMode: (mode: ModelTestInputMode) => void;
  setNativeSeedMode: (ioKey: string, seedMode: string) => void;
  setNativeValues: (next: Record<string, unknown>) => void;
} {
  const { activeKeyRef, activeSession, mode, patchSession, selectedCandidate, workflowIO } = args;
  /* 输入方式按会话格持久化：切到别的格子保留各自的统一 / JSON / 原生档；
   * 非本地工作流候选没有原生 IO，存储值回落统一输入。 */
  const inputMode =
    activeSession.inputMode === "native" && selectedCandidate?.workflow === undefined
      ? "unified"
      : activeSession.inputMode;
  const setInputMode = useCallback(
    (nextMode: ModelTestInputMode) => {
      const next =
        nextMode === "native" && selectedCandidate?.workflow === undefined ? "unified" : nextMode;
      patchSession(activeKeyRef.current, { inputMode: next });
    },
    [activeKeyRef, patchSession, selectedCandidate],
  );

  /* 原生 IO 表单值：工作流详情到达后按当前模式播种默认值（用户已改过则保留）。
   * 会话键含模式 / 模型，切格即重新播种；没有可编辑端口时不写空表，避免无谓重渲。 */
  useEffect(() => {
    if (workflowIO === null || Object.keys(workflowIO).length === 0) {
      return;
    }
    if (Object.keys(activeSession.nativeValues).length > 0) {
      return;
    }
    const defaults = defaultInputValues(workflowIO, mode);
    if (Object.keys(defaults).length === 0) {
      return;
    }
    patchSession(activeKeyRef.current, {
      nativeValues: defaults,
      nativeSeedModes: seedModesForNativeIO(workflowIO, mode),
    });
  }, [activeKeyRef, activeSession.nativeValues, mode, patchSession, workflowIO]);

  const setNativeValues = useCallback(
    (next: Record<string, unknown>) => {
      patchSession(activeKeyRef.current, { nativeValues: next });
    },
    [activeKeyRef, patchSession],
  );
  const setNativeSeedMode = useCallback(
    (ioKey: string, seedMode: string) => {
      patchSession(activeKeyRef.current, (base) => ({
        nativeSeedModes: { ...base.nativeSeedModes, [ioKey]: seedMode },
      }));
    },
    [activeKeyRef, patchSession],
  );
  const nativeState = useMemo(
    () => ({
      io: workflowIO,
      seedModes: activeSession.nativeSeedModes,
      values: activeSession.nativeValues,
    }),
    [activeSession.nativeSeedModes, activeSession.nativeValues, workflowIO],
  );
  return {
    inputMode,
    nativeSeedModes: activeSession.nativeSeedModes,
    nativeState,
    nativeValues: activeSession.nativeValues,
    setInputMode,
    setNativeSeedMode,
    setNativeValues,
  };
}
