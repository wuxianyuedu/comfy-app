"use client";

// ── 模式契约的撤销 / 重做（ISSUE #5750）───────────────────────────────
// 历史只在本次会话的内存里（不进分发产物、不清当前契约）。每个模式各自一条
// 快照栈：记录「改之前那份」，撤销把当前压进 future、弹回上一版；重做反过来。
//
// 「最近变更」是一笔**归属于版次**的读数（ISSUE #5879）：它描述的是「当前这一版
// 是怎么来的」，所以草稿被整体换掉时（还原默认 / 切模式 / 撤销 / 重做 / 导入）
// 那笔读数必须一起作废 —— 否则还原到默认之后，界面上还挂着「删除 1」，
// 说的是上一版的事。

import { useCallback, useRef, useState } from "react";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";

export type ContractChangeSummary = {
  added: Array<string>;
  mode: string;
  removed: Array<string>;
  requiredChanged: Array<string>;
};

/** 一笔变更摘要 + 它描述的那一版（`draft` 就是记录时的「改之后」那份）。 */
export type ContractChangeEntry = {
  draft: ModeContract;
  summary: ContractChangeSummary;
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
  const [lastEntry, setLastEntry] = useState<ContractChangeEntry | null>(null);

  const record = useCallback((before: ModeContract, after: ModeContract) => {
    const history = historyRef.current;
    const stack = history.past.get(after.mode) ?? [];
    history.past.set(after.mode, [...stack, before]);
    history.future.delete(after.mode);
    setLastEntry({ draft: after, summary: summarize(before, after) });
    force((n) => n + 1);
  }, []);

  /* 草稿被整体换掉时调用（还原默认 / 切模式 / 从历史恢复 / 导入）：这一版不是
   * 由「改一格」来的，上一版那笔摘要与它无关了。 */
  const forget = useCallback(() => {
    setLastEntry(null);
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
    forget,
    /** 最近一次变更（含它描述的那一版；调用方拿当前草稿去比，见 `forget` 的注释）。 */
    lastEntry,
    record,
    redo,
    undo,
  };
}

/** 摘要只对「它描述的那一版」成立（ISSUE #5879）：还原默认之后草稿换了一版，
 *  此前那一笔「删除 1」必须跟着消失，否则界面在描述一件已经不成立的事。
 *
 *  判据是引用相等 —— 历史栈里存的就是草稿对象本身，`setDraft` 换一版必然换引用；
 *  这一条比「序列化后是否相同」更严，也正因为它严：改回原样再改走另一步是两次
 *  变更，各自有各自的摘要。 */
export function changeSummaryFor(
  entry: ContractChangeEntry | null,
  draft: ModeContract | null,
): ContractChangeSummary | null {
  return entry && draft && entry.draft === draft ? entry.summary : null;
}
