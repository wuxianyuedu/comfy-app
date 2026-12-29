"use client";

// 工坊「模型适配」的动作层：切换模型、追加模式与「待确认动作」状态机。
// 保存动作在 `use-model-adapters-persistence`，状态与查询在
// `use-model-adapters-state`。

import { useCallback } from "react";

import { adapterInputsFromContract } from "~/lib/workshop/model-mode-contract";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";

import { useModelAdaptersPersistence } from "./use-model-adapters-persistence";
import type { useModelAdaptersState } from "./use-model-adapters-state";

type ModelAdaptersState = ReturnType<typeof useModelAdaptersState>;

export function useModelAdaptersActions(state: ModelAdaptersState) {
  const {
    adaptersQ,
    baseline,
    draftCacheRef,
    dirty,
    modeContracts,
    pendingAction,
    selectedModel,
    setBaseline,
    setDraft,
    setDraftState,
    setMessage,
    setPendingAction,
    setSelectedModel,
  } = state;

  const persistence = useModelAdaptersPersistence(state);
  const { officialSaving, save, saveOfficial } = persistence;

  const applySelectModel = useCallback(
    (name: string) => {
      setPendingAction(null);
      setSelectedModel(name);
      setMessage(null);
      // 切模型先清空当前草稿 / 基线，避免加载期间拿上一个模型的数据编辑；
      // 渲染期播种会恢复缓存草稿，或等存档到达后再播种。
      setDraftState([]);
      setBaseline([]);
    },
    [setPendingAction, setSelectedModel, setMessage, setDraftState, setBaseline],
  );

  const selectModel = useCallback(
    (name: string) => {
      if (name === selectedModel) {
        return;
      }
      if (dirty) {
        setPendingAction({ kind: "switch", name });
        return;
      }
      applySelectModel(name);
    },
    [selectedModel, dirty, applySelectModel, setPendingAction],
  );

  const addMode = useCallback(
    (mode: string) => {
      setDraft((prev) =>
        prev.some((a) => a.mode === mode)
          ? prev
          : [
              ...prev,
              {
                mode,
                // 默认输入清单来自**生效的模式契约**（effectiveModeContract =
                // 成品配置〔项目默认〕→ 本机覆盖逐模式压过它）——
                // 统一口在这里先定义、适配器只做翻译；与契约编辑器的初值同源，
                // 不会出现「编辑器看到 A、适配器预填 B」。
                inputs: adapterInputsFromContract(
                  effectiveModeContract(mode, modeContracts.contracts, modeContracts.configured)
                    .contract,
                ),
                outputField: "",
              },
            ],
      );
    },
    [modeContracts.configured, modeContracts.contracts, setDraft],
  );

  /* 还原默认：回到服务端当前存档——二次确认后才执行。 */
  const executeReset = useCallback(() => {
    const next = parseRemoteModeAdapters(adaptersQ.data?.adapters ?? []);
    setDraftState(next);
    if (selectedModel) {
      draftCacheRef.current.set(selectedModel, next);
    }
    setMessage(null);
    setPendingAction(null);
  }, [adaptersQ.data, selectedModel, setDraftState, draftCacheRef, setMessage, setPendingAction]);

  const reset = useCallback(() => {
    if (!selectedModel) {
      return;
    }
    setPendingAction({ kind: "reset" });
  }, [selectedModel, setPendingAction]);

  const cancelPending = useCallback(() => {
    setPendingAction(null);
  }, [setPendingAction]);

  const discardPending = useCallback(() => {
    const action = pendingAction;
    if (!action) {
      return;
    }
    if (action.kind === "switch") {
      setDraftState(baseline);
      if (selectedModel) {
        draftCacheRef.current.set(selectedModel, baseline);
      }
      applySelectModel(action.name);
      return;
    }
    executeReset();
  }, [
    pendingAction,
    baseline,
    selectedModel,
    applySelectModel,
    executeReset,
    setDraftState,
    draftCacheRef,
  ]);

  const savePending = useCallback(async () => {
    const action = pendingAction;
    if (!action) {
      return;
    }
    const ok = await save();
    if (!ok) {
      return;
    }
    if (action.kind === "switch") {
      applySelectModel(action.name);
      return;
    }
    setPendingAction(null);
  }, [pendingAction, save, applySelectModel, setPendingAction]);

  return {
    addMode,
    cancelPending,
    discardPending,
    officialSaving,
    reset,
    save,
    saveOfficial,
    savePending,
    selectModel,
  };
}
