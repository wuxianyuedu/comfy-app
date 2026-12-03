"use client";

// ── 模式契约的撤销 / 重做（ISSUE #5750）───────────────────────────────
// 历史只在本次会话的内存里（不进分发产物、不清当前契约）。每个模式各自一条
// 快照栈：记录「改之前那份」，撤销把当前压进 future、弹回上一版；重做反过来。

import { useCallback, useRef, useState } from "react";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";

export type ContractChangeSummary = {
  added: Array<string>;
  mode: string;
  removed: Array<string>;
  requiredChanged: Array<string>;
};

function summarize(before: ModeContract, after: ModeContract): ContractChangeSummary {
  const beforeIds = new Set(before.inputs);
  const afterIds = new Set(after.inputs);
  return {
    added: after.inputs.filter((id) => !beforeIds.has(id)),
    mode: after.mode,
    removed: before.inputs.filter((id) => !afterIds.has(id)),
    requiredChanged: after.inputs.filter(
      (id) => before.required?.includes(id) !== after.required?.includes(id),
    ),
  };
}

export function useModeContractHistory() {
  const historyRef = useRef<{
    future: Map<string, Array<ModeContract>>;
    past: Map<string, Array<ModeContract>>;
  }>({ future: new Map(), past: new Map() });
  const [, force] = useState(0);
  const [lastChange, setLastChange] = useState<ContractChangeSummary | null>(null);

  const record = useCallback((before: ModeContract, after: ModeContract) => {
    const history = historyRef.current;
    const stack = history.past.get(after.mode) ?? [];
    history.past.set(after.mode, [...stack, before]);
    history.future.delete(after.mode);
    setLastChange(summarize(before, after));
    force((n) => n + 1);
  }, []);

  const undo = useCallback((mode: string, current: ModeContract): ModeContract | null => {
    const history = historyRef.current;
    const stack = history.past.get(mode) ?? [];
    if (stack.length === 0) {
      return null;
    }
    const restored = stack.at(-1);
    if (!restored) {
      return null;
    }
    history.past.set(mode, stack.slice(0, -1));
    history.future.set(mode, [...(history.future.get(mode) ?? []), current]);
    force((n) => n + 1);
    return restored;
  }, []);

  const redo = useCallback((mode: string, current: ModeContract): ModeContract | null => {
    const history = historyRef.current;
    const stack = history.future.get(mode) ?? [];
    if (stack.length === 0) {
      return null;
    }
    const restored = stack.at(-1);
    if (!restored) {
      return null;
    }
    history.future.set(mode, stack.slice(0, -1));
    history.past.set(mode, [...(history.past.get(mode) ?? []), current]);
    force((n) => n + 1);
    return restored;
  }, []);

  return {
    canRedo: (mode: string | null) =>
      mode !== null && (historyRef.current.future.get(mode)?.length ?? 0) > 0,
    canUndo: (mode: string | null) =>
      mode !== null && (historyRef.current.past.get(mode)?.length ?? 0) > 0,
    lastChange,
    record,
    redo,
    undo,
  };
}
