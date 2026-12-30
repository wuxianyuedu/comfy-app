"use client";

// ── 「模式契约」编辑器的草稿状态与自动保存 ────────────────────────────────
// 从 useModeContractEditor 拆出：草稿 / 选中模式 / 历史快照 / 自动保存队列都在这里，
// 输入口编辑动作在 `use-mode-contract-draft-inputs`，主 hook 只做接线。

import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { effectiveModeContract } from "../mode-contract-config";
import { modeContractSignature, type ModeContract } from "~/lib/workshop/model-mode-contract";
import { changeSummaryFor, useModeContractHistory } from "./use-mode-contract-history";
import { useModeContractSaveQueue } from "./use-mode-contract-save-queue";
import type { useModeContracts } from "./use-mode-contracts";

function useDraftHistorySnapshot(
  draft: ModeContract | null,
  recordHistory: (before: ModeContract, after: ModeContract) => void,
  suppressRecordRef: MutableRefObject<boolean>,
): void {
  const prevDraftRef = useRef<ModeContract | null>(null);
  useEffect(() => {
    if (suppressRecordRef.current) {
      suppressRecordRef.current = false;
      prevDraftRef.current = draft;
      return;
    }
    const prev = prevDraftRef.current;
    if (prev && draft && prev !== draft && prev.mode === draft.mode) {
      recordHistory(prev, draft);
    }
    prevDraftRef.current = draft;
  }, [draft, recordHistory, suppressRecordRef]);
}
export function useModeContractDraftState(registry: ReturnType<typeof useModeContracts>) {
  const [mode, setMode] = useState<string | null>(null);
  const [draft, setDraft] = useState<ModeContract | null>(null);
  const [saved, setSaved] = useState(false);
  const [savedKind, setSavedKind] = useState<"local" | null>(null);

  /* 自动保存队列：切模式 / 卸载 / 去抖都把当前草稿交它串行落盘，
   * 失败按模式留住草稿，重新选中时还原并显示失败原因。 */
  const markSaved = useCallback(() => {
    setSaved(true);
    setSavedKind("local");
  }, []);
  const queue = useModeContractSaveQueue(registry.save, registry.contracts, markSaved);
  /* 三个稳定引用：去抖 / 切模式 / 卸载都经它们调最新版本，不必把 registry /
   * 队列身份排进依赖数组（身份随注册表刷新而变）。 */
  const enqueueRef = useRef(queue.enqueue);
  useEffect(() => {
    enqueueRef.current = queue.enqueue;
  }, [queue.enqueue]);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  /* 历史快照：同模式草稿变化记「改之前」；整体换版走抑制位并同步清摘要。 */
  const history = useModeContractHistory();
  const suppressRecordRef = useRef(false);
  useDraftHistorySnapshot(draft, history.record, suppressRecordRef);

  /* 「整体换版」的唯一出口：换草稿 + 作废上一笔摘要。 */
  const restoreDraft = useCallback(
    (next: ModeContract) => {
      suppressRecordRef.current = true;
      draftRef.current = next;
      setDraft(next);
      setSaved(false);
      setSavedKind(null);
      history.forget();
    },
    [history],
  );
  const applyFromHistory = useCallback(
    (contract: ModeContract) => {
      restoreDraft(contract);
      void enqueueRef.current(contract);
    },
    [restoreDraft],
  );

  /* 草稿相对生效值有没有改动：左栏「未保存」标记与切换确认共用。 */
  const dirty = useMemo(() => {
    if (!draft || !mode) {
      return false;
    }
    const effective = effectiveModeContract(mode, registry.contracts, registry.configured).contract;
    return modeContractSignature(draft) !== modeContractSignature(effective);
  }, [draft, mode, registry.contracts, registry.configured]);

  const doSelect = useCallback(
    (next: string, explicit?: ModeContract) => {
      /* 该模式有未落盘成功的草稿时还原它：保存失败不能因为切走就被顶掉。 */
      const failed = queue.failedDrafts.get(next);
      setMode(next);
      /* 换了模式就换了版次：上一笔摘要是另一个模式的事。 */
      restoreDraft(
        failed?.contract ??
          explicit ??
          effectiveModeContract(next, registry.contracts, registry.configured).contract,
      );
    },
    [queue.failedDrafts, registry.configured, registry.contracts, restoreDraft],
  );

  const selectMode = useCallback(
    (next: string, explicit?: ModeContract) => {
      if (next === mode) {
        return;
      }
      /* 修改即自动保存：切走前把当前草稿入队，失败草稿由队列
       * 按模式留住，doSelect 下次选中时还原。 */
      if (dirty && draft) {
        void enqueueRef.current(draft);
      }
      doSelect(next, explicit);
    },
    [dirty, draft, mode, doSelect],
  );

  const clearFailedModes = queue.clearFailedModes;
  const resetToDefault = useCallback(async () => {
    if (!mode) {
      return;
    }
    const effective = await registry.resetToDefault(mode);
    clearFailedModes([mode]);
    if (effective) {
      /* 还原到默认之后草稿已经不是摘要描述的那一版 —— 挂着「删除 1」等于在说一件
       *  已经不成立的事。 */
      restoreDraft(effective);
    }
  }, [clearFailedModes, mode, registry, restoreDraft]);

  /* 失败要有用户可见出口：错误由队列接住、按模式留住草稿。 */
  const save = useCallback(async () => {
    if (!draft) {
      return;
    }
    await enqueueRef.current(draft);
  }, [draft]);

  /* 撤销 / 重做：恢复上一版草稿后走同一条自动保存队列。 */
  const undo = useCallback(() => {
    if (!mode || !draft) {
      return;
    }
    const restored = history.undo(mode, draft);
    if (restored) {
      applyFromHistory(restored);
    }
  }, [mode, draft, history, applyFromHistory]);
  const redo = useCallback(() => {
    if (!mode || !draft) {
      return;
    }
    const restored = history.redo(mode, draft);
    if (restored) {
      applyFromHistory(restored);
    }
  }, [mode, draft, history, applyFromHistory]);

  /* 修改即自动保存：800ms 去抖，切模式 / 卸载前补存。 */
  useEffect(() => {
    if (!dirty || !draft) {
      return;
    }
    const timer = setTimeout(() => {
      void enqueueRef.current(draft);
    }, 800);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, dirty]);
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(
    () => () => {
      if (dirtyRef.current && draftRef.current) {
        void enqueueRef.current(draftRef.current);
      }
    },
    [],
  );

  /* 保存失败只归到失败的那个模式：当前模式正常时不能显示「自动保存失败」，
   * 其它模式的失败另走独立提示 + 左栏持久标记。 */
  const currentFailure = mode ? queue.failedDrafts.get(mode) : undefined;
  const failedModes = useMemo(() => [...queue.failedDrafts.keys()], [queue.failedDrafts]);

  return {
    mode,
    draft,
    dirty,
    saved,
    savedKind,
    saveError: currentFailure?.error ?? null,
    failedModes,
    selectMode,
    resetToDefault,
    save,
    undo,
    redo,
    canUndo: history.canUndo(mode),
    canRedo: history.canRedo(mode),
    lastChange: changeSummaryFor(history.lastEntry, draft),
    applyFromHistory,
    restoreDraft,
    clearFailedModes,
    /* 输入口编辑动作需要的是原始 setter（它只改草稿字段 + 复位 saved）。 */
    setDraftRaw: setDraft,
    setSavedRaw: setSaved,
    /* 模式级整表操作与草稿自动保存共用串行链。 */
    enqueueRegistry: queue.enqueueRegistry,
    enqueueRegistryResult: queue.enqueueRegistryResult,
    /* 对外 setDraft 会同时复位 saved / savedKind（整体换一版草稿）。 */
    setDraft: (next: ModeContract) => {
      setDraft(next);
      setSaved(false);
      setSavedKind(null);
    },
  };
}
