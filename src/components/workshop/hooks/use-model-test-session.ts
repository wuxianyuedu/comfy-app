"use client";

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";

import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";

import { emptyModelTestSession, type ModelTestSession } from "./use-model-test-generate";
import { MODEL_TEST_TASK_LOG_LIMIT } from "./model-test-session";

export type ModelTestSessionsSetter = Dispatch<SetStateAction<Record<string, ModelTestSession>>>;
export type ModelTestSessionPatch =
  | Partial<ModelTestSession>
  | ((base: ModelTestSession) => Partial<ModelTestSession>);

/* 运行记录捕获「该次运行的实际请求行」时读的会话快照：生成是异步编排，闭包里的
 * sessions 可能滞后，统一经这个每渲染后同步的 ref 取最新预览读数。 */
export function usePreviewRowsReader(sessions: Record<string, ModelTestSession>) {
  const sessionsRef = useRef(sessions);
  useEffect(() => {
    sessionsRef.current = sessions;
  });
  return useCallback((key: string) => sessionsRef.current[key]?.previewRows ?? [], []);
}

export function useModelTestSessionMutators(setSessions: ModelTestSessionsSetter): {
  appendResponseRows: (key: string, rows: ReadonlyArray<ApiCallDebugRow>) => void;
  appendTaskLog: (key: string, entry: TaskLogEntry) => void;
  patchSession: (key: string, patch: ModelTestSessionPatch) => void;
} {
  const patchSession = useCallback(
    (key: string, patch: ModelTestSessionPatch) => {
      setSessions((prev) => {
        const base = prev[key] ?? emptyModelTestSession();
        const resolved = typeof patch === "function" ? patch(base) : patch;
        return { ...prev, [key]: { ...base, ...resolved } };
      });
    },
    [setSessions],
  );
  const appendResponseRows = useCallback(
    (key: string, rows: ReadonlyArray<ApiCallDebugRow>) => {
      if (rows.length === 0) {
        return;
      }
      setSessions((prev) => {
        const base = prev[key] ?? emptyModelTestSession();
        return { ...prev, [key]: { ...base, responseRows: [...base.responseRows, ...rows] } };
      });
    },
    [setSessions],
  );
  const appendTaskLog = useCallback(
    (key: string, entry: TaskLogEntry) => {
      setSessions((prev) => {
        const base = prev[key] ?? emptyModelTestSession();
        return {
          ...prev,
          [key]: {
            ...base,
            taskLogs: [...base.taskLogs, entry].slice(-MODEL_TEST_TASK_LOG_LIMIT),
          },
        };
      });
    },
    [setSessions],
  );
  return { appendResponseRows, appendTaskLog, patchSession };
}
