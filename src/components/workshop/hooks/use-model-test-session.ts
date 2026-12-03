"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";

import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";

import { emptyModelTestSession, type ModelTestSession } from "./use-model-test-generate";

export type ModelTestSessionsSetter = Dispatch<SetStateAction<Record<string, ModelTestSession>>>;
export type ModelTestSessionPatch =
  | Partial<ModelTestSession>
  | ((base: ModelTestSession) => Partial<ModelTestSession>);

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
        return { ...prev, [key]: { ...base, taskLogs: [...base.taskLogs, entry].slice(-300) } };
      });
    },
    [setSessions],
  );
  return { appendResponseRows, appendTaskLog, patchSession };
}
