"use client";

// ── 「模式契约」编辑器：逻辑层（规范 17 §17.2 第②层）────────────────────
// 选模式 → 编辑该模式的统一输入 → 保存注册表。
//
// 两个入口（工坊 / 工作流库）共用这一份逻辑：它们编辑的是同一份注册表，
// 状态机也完全一样，只有「弹窗从哪打开」不同。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  isContractInputLabelTaken,
  moveContractInput,
  moveContractInputTo,
  nextCustomInputId,
  nextReferenceImageId,
  requiredInputsFor,
  setContractInputsRequired,
  type ModeContract,
  type ModeContractCustomConfig,
  type ModeContractCustomKind,
  type ModeContractInputId,
} from "~/lib/workshop/model-mode-contract";
import { effectiveModeContract } from "../mode-contract-config";
import { useModeContractBatch } from "./use-mode-contract-batch";
import {
  changeSummaryFor,
  useModeContractHistory,
  type ContractChangeSummary,
} from "./use-mode-contract-history";
import { useModeContractSaveQueue } from "./use-mode-contract-save-queue";
import { useModeContracts } from "./use-mode-contracts";

export type ModeContractEditorController = {
  /** 新增一个自定义口（作者填名 + 选简单类型）。空名不生效。 */
  addCustomInput: (
    label: string,
    kind: ModeContractCustomKind,
    config?: ModeContractCustomConfig,
  ) => void;
  /** 追加一个输入口（参考图由调用方传 `nextReferenceImageId` 的结果）。 */
  appendInput: (id: ModeContractInputId) => void;
  /** 把当前草稿批量应用到若干模式（#5751）：逐模式入保存队列。 */
  applyToModes: (modes: ReadonlyArray<string>) => Promise<void>;
  canRedo: boolean;
  canUndo: boolean;
  /** 成品配置基准（项目默认）—— 判「已改」用它（服务端现读，改基线即生效）。 */
  configured: Array<ModeContract>;
  /** 当前草稿相对生效值有没有待落盘的修改（左栏「未保存」标记；自动保存的依据）。 */
  dirty: boolean;
  /** 当前编辑的契约草稿（null = 未选模式）。 */
  draft: ModeContract | null;
  /** 曲线救国的兜底：契约里一个必备口都没勾时要不要提示（视图据此给提示）。 */
  hasAnyRequired: boolean;
  /** 导入注册表（#5749）：并入当前注册表后落盘。 */
  importContracts: (contracts: Array<ModeContract>) => Promise<void>;
  /** 该口当前是不是必备口（缺了它这条模式在工坊里驱动不起来）。 */
  isRequired: (id: ModeContractInputId) => boolean;
  /** 最近一次变更摘要（#5750）。只对**它描述的那一版**成立（#5879）：还原默认 /
   *  切模式 / 撤销 / 重做 / 导入之后草稿换了一版，这里随之归 null。 */
  lastChange: ContractChangeSummary | null;
  /** 当前编辑的模式码（null = 未选）。 */
  mode: string | null;
  /** 上移 / 下移一个输入口（`delta` = -1 / +1）—— 顺序即工坊对外的参数顺序。 */
  moveInput: (id: ModeContractInputId, delta: number) => void;
  /** 拖拽 / 键盘移动到目标索引；只改顺序。 */
  moveInputTo: (id: ModeContractInputId, targetIndex: number) => void;
  /** 下一个可追加的参考图口 id（没有选中模式时为 null）。 */
  nextReferenceImageId: ModeContractInputId | null;
  redo: () => void;
  /** 移除某个输入口（自定义口连着它的定义一起移除）。 */
  removeInput: (id: ModeContractInputId) => void;
  /** 批量移除；至少保留一个输入口。 */
  removeInputs: (ids: ReadonlyArray<ModeContractInputId>) => void;
  /** 改一个自定义口的展示名（空名不生效，保持原名）。 */
  renameCustomInput: (id: ModeContractInputId, label: string) => void;
  /** 批量还原若干模式到默认（#5751）。 */
  resetModes: (modes: ReadonlyArray<string>) => Promise<void>;
  /** 「还原默认」进行中。 */
  resetting: boolean;
  /** 还原当前模式到默认：从本机覆盖移除、草稿回到成品配置（ISSUE #3396 反馈 2）。 */
  resetToDefault: () => Promise<void>;
  /** 保存当前草稿（并入整份注册表）。 */
  save: () => Promise<void>;
  /** 本次打开期间是否已成功保存过（视图据此提示「另一处已生效」）。 */
  saved: boolean;
  savedKind: "local" | null;
  /** 最近一次保存失败的**用户可读**原因（null = 没有挂起的失败）。
   *  失败路径必须有用户可见出口（#3637）：此前错误一路抛到无人接的
   *  `void controller.save()` 上，界面只转圈、不提示、改动也不生效。 */
  saveError: string | null;
  saving: boolean;
  /** 打开某模式的契约编辑（初值 = 已改过的用改过的，否则内置默认）。
   *  修改即自动保存（#3949）：切走前先把挂起的修改落盘，不需要确认弹窗。 */
  selectMode: (mode: string) => void;
  setDraft: (draft: ModeContract) => void;
  /** 批量设置必备 / 可选。 */
  setInputsRequired: (ids: ReadonlyArray<ModeContractInputId>, required: boolean) => void;
  /** 生效注册表（成品配置 + 本机覆盖，逐模式合并）。 */
  stored: Array<ModeContract>;
  /** 切换某个口的「必备」状态。 */
  toggleRequired: (id: ModeContractInputId) => void;
  /** 撤销 / 重做（#5750）：只动本模式草稿，由自动保存落盘。 */
  undo: () => void;
};

export function useModeContractEditor(): ModeContractEditorController {
  const registry = useModeContracts();
  const [mode, setMode] = useState<string | null>(null);
  const [draft, setDraft] = useState<ModeContract | null>(null);
  const [saved, setSaved] = useState(false);
  const [savedKind, setSavedKind] = useState<"local" | null>(null);

  /* 自动保存队列（#5746）：切模式 / 卸载 / 去抖都把当前草稿交它串行落盘，
   * 失败按模式留住草稿，重新选中时还原并显示失败原因。 */
  const markSaved = useCallback(() => {
    setSaved(true);
    setSavedKind("local");
  }, []);
  const queue = useModeContractSaveQueue(registry.save, registry.contracts, markSaved);
  /* 三个稳定引用：去抖 / 切模式 / 卸载都经它们调最新版本，不必把
   * registry、队列身份排进各自的依赖数组（身份随注册表刷新而变）。 */
  const enqueueRef = useRef(queue.enqueue);
  useEffect(() => {
    enqueueRef.current = queue.enqueue;
  }, [queue.enqueue]);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  /* 历史快照（#5750）：任何同一模式内的草稿变化都记一笔「改之前」。
   * 切模式与从历史恢复不记（否则切走再回来会塞一条无意义快照）。
   * 「整体换版」的几处（restoreDraft）也走抑制位，并在同一个提交里把摘要清掉 ——
   * 这两件必须**同批**：只清摘要不抑制，紧随其后的记录会把一笔假的「新增 N 个口」
   * 又写回去（#5879 第一版的现场：还原默认后摘要变成「新增 0 / 删除 1」）。 */
  const history = useModeContractHistory();
  const { record: recordHistory } = history;
  const prevDraftRef = useRef<ModeContract | null>(null);
  const suppressRecordRef = useRef(false);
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
  }, [draft, recordHistory]);

  /* 「整体换版」的唯一出口：换草稿 + 作废上一笔摘要（#5879）。切模式、还原默认、
   * 从历史恢复、导入都经它 —— 各写一遍就是四个地方各有一个漏掉的机会。 */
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

  /* 草稿相对生效值有没有改动（ISSUE #3762）：左栏「未保存」标记与切换确认
   * 共用这一份判据。保存 / 还原默认之后草稿回到生效值，自动归为不脏。 */
  const dirty = useMemo(() => {
    if (!draft || !mode) {
      return false;
    }
    const effective = effectiveModeContract(mode, registry.contracts, registry.configured).contract;
    return JSON.stringify(draft) !== JSON.stringify(effective);
  }, [draft, mode, registry.contracts, registry.configured]);

  const doSelect = useCallback(
    (next: string) => {
      /* 该模式有未落盘成功的草稿时还原它（#5746）：保存失败不能因为切走
       * 就被新模式的草稿顶掉，重新选中要能看见并重试。 */
      const failed = queue.failedDrafts.get(next);
      setMode(next);
      /* 换了模式就换了版次：上一笔摘要是另一个模式的事（#5879）。 */
      restoreDraft(
        failed
          ? failed.contract
          : effectiveModeContract(next, registry.contracts, registry.configured).contract,
      );
    },
    [queue.failedDrafts, registry.configured, registry.contracts, restoreDraft],
  );

  const selectMode = useCallback(
    (next: string) => {
      if (next === mode) {
        return;
      }
      /* 修改即自动保存（#3949 / #5746）：切走前把当前草稿入队（不等去抖、
       * 也不等待落盘），队列串行保证多份草稿不互相覆盖；失败草稿由队列
       * 按模式留住，doSelect 下次选中时还原。 */
      if (dirty && draft) {
        void enqueueRef.current(draft);
      }
      doSelect(next);
    },
    [dirty, draft, mode, doSelect],
  );

  const appendInput = useCallback((id: ModeContractInputId) => {
    setDraft((prev) =>
      prev && !prev.inputs.includes(id) ? { ...prev, inputs: [...prev.inputs, id] } : prev,
    );
    setSaved(false);
  }, []);

  const removeInput = useCallback((id: ModeContractInputId) => {
    setDraft((prev) => {
      if (!prev) {
        return prev;
      }
      /* 至少保留一个输入口（#3637）：服务端 `modeContractsInputSchema` 对
       * `inputs` 有 `min(1)`，空清单的保存必被打回；归一化侧也把空条目丢弃。
       * 界面若放行「删到空」，用户会进一个怎么都存不下来的死状态 —— 在源头
       * 拦住（视图同步禁用最后一口的移除按钮并给提示）。 */
      if (prev.inputs.length <= 1) {
        return prev;
      }
      const inputs = prev.inputs.filter((x) => x !== id);
      return {
        ...prev,
        inputs,
        /* 自定义口没删定义的话，「全部参数」里会留下一个不在清单里的幽灵口 ——
         *  它已经没有任何入口能再加回来。 */
        ...(prev.customInputs
          ? { customInputs: prev.customInputs.filter((def) => def.id !== id) }
          : {}),
        /* 口都没了，它的「必备」也跟着消失 —— 留一个指向不存在口的必备项，
         *  会让「缺了必备口」的判据永远为真。 */
        required: requiredInputsFor({ inputs, required: prev.required }),
      };
    });
    setSaved(false);
  }, []);

  /* 调序只动 `inputs` 的顺序：顺序就是工坊对外的参数顺序（数组下标即界面上的
   * 序号），另存一份顺序必然与它走散。越界时纯函数返回原数组，这里不再判一次。 */
  const moveInput = useCallback((id: ModeContractInputId, delta: number) => {
    setDraft((prev) =>
      prev ? { ...prev, inputs: moveContractInput(prev.inputs, id, delta) } : prev,
    );
    setSaved(false);
  }, []);
  const moveInputTo = useCallback((id: ModeContractInputId, targetIndex: number) => {
    setDraft((prev) =>
      prev ? { ...prev, inputs: moveContractInputTo(prev.inputs, id, targetIndex) } : prev,
    );
    setSaved(false);
  }, []);
  const removeInputs = useCallback((ids: ReadonlyArray<ModeContractInputId>) => {
    setDraft((prev) => {
      if (!prev) {
        return prev;
      }
      const selected = new Set(ids);
      const inputs = prev.inputs.filter((id) => !selected.has(id));
      if (inputs.length === 0) {
        return prev;
      }
      return {
        ...prev,
        inputs,
        ...(prev.customInputs
          ? { customInputs: prev.customInputs.filter((def) => !selected.has(def.id)) }
          : {}),
        required: requiredInputsFor({ inputs, required: prev.required }),
      };
    });
    setSaved(false);
  }, []);
  const setInputsRequired = useCallback(
    (ids: ReadonlyArray<ModeContractInputId>, required: boolean) => {
      setDraft((prev) => (prev ? setContractInputsRequired(prev, ids, required) : prev));
      setSaved(false);
    },
    [],
  );

  /* 自定义口：id 由系统生成（把类型编进去，见 `nextCustomInputId`），作者只填
   *  名字 —— 名字单独存在 `customInputs` 里，落点/封装/适配器一律按 id 走。 */
  const addCustomInput = useCallback(
    (label: string, kind: ModeContractCustomKind, config?: ModeContractCustomConfig) => {
      const trimmed = label.trim();
      if (!trimmed) {
        return;
      }
      setDraft((prev) => {
        if (!prev) {
          return prev;
        }
        if (isContractInputLabelTaken(trimmed, prev.inputs, prev.customInputs ?? [])) {
          return prev;
        }
        const id = nextCustomInputId(prev.inputs, kind);
        return {
          ...prev,
          inputs: [...prev.inputs, id],
          customInputs: [...(prev.customInputs ?? []), { config, id, label: trimmed, kind }],
        };
      });
      setSaved(false);
    },
    [],
  );

  const renameCustomInput = useCallback((id: ModeContractInputId, label: string) => {
    const trimmed = label.trim();
    if (!trimmed) {
      return;
    }
    setDraft((prev) => {
      if (!prev?.customInputs) {
        return prev;
      }
      if (isContractInputLabelTaken(trimmed, prev.inputs, prev.customInputs, id)) {
        return prev;
      }
      return {
        ...prev,
        customInputs: prev.customInputs.map((def) =>
          def.id === id ? { ...def, label: trimmed } : def,
        ),
      };
    });
    setSaved(false);
  }, []);

  /** 该模式下生效的必备口（配过用配过的，没配过回落内置默认）。 */
  const effectiveRequired = useMemo(
    () =>
      draft
        ? requiredInputsFor({
            inputs: draft.inputs,
            required: draft.required,
          })
        : [],
    [draft],
  );

  const isRequired = useCallback(
    (id: ModeContractInputId) => effectiveRequired.includes(id),
    [effectiveRequired],
  );
  const toggleRequired = useCallback((id: ModeContractInputId) => {
    setDraft((prev) => {
      if (!prev) {
        return prev;
      }
      /* 第一次改动就先把生效值固化下来（`required` 从 undefined 变实数组）——
       * 不固化的话每次读回落内置默认，「取消勾选提示词」这个操作会被默认值
       * 立刻复活，勾选框点不掉。 */
      const current = requiredInputsFor({
        inputs: prev.inputs,
        required: prev.required,
      });
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      const nextIds = new Set<string>(next);
      return {
        ...prev,
        required: prev.inputs.filter((x) => nextIds.has(x)),
      };
    });
    setSaved(false);
  }, []);

  const resetToDefault = useCallback(async () => {
    if (!mode) {
      return;
    }
    const effective = await registry.resetToDefault(mode);
    if (effective) {
      /* 还原到默认之后草稿已经不是摘要描述的那一版 —— 挂着「删除 1」等于在说一件
       *  已经不成立的事（#5879 的现场：还原了，历史仍显示删除 1）。 */
      restoreDraft(effective);
    }
  }, [mode, registry, restoreDraft]);

  /* 失败要有用户可见出口（#3637 / #5746）：错误由队列接住、按模式留住草稿，
   * 视图据此给失败文案与重试 —— 不再抛给无人接的 `void` promise。 */
  const save = useCallback(async () => {
    if (!draft) {
      return;
    }
    await enqueueRef.current(draft);
  }, [draft]);

  /* 撤销 / 重做（#5750）：恢复上一版草稿后走同一条自动保存队列。 */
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

  /* 批量 / 导入流程独立成子 hook（#5749 / #5751）。 */
  const batch = useModeContractBatch(registry);

  /* ── 修改即自动保存（#3949 需求 1 / #5746）──────────────────────────
   * 草稿一变就排队（800ms 去抖）落本机覆盖，不再有「保存模式契约」按钮；
   * 失败由队列按模式留住草稿，视图据此展示与重试。切模式 / 卸载前由
   * selectMode 与下面的清理把去抖窗口里没落盘的修改入队（最多丢 0 字节）。 */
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

  /* 当前模式的失败优先于队列的最后一次错误：重新选中失败模式时展示的
   * 必须是那一份草稿的原因，而不是别的模式刚报的错。 */
  const currentFailure = mode ? queue.failedDrafts.get(mode) : undefined;

  return {
    mode,
    draft,
    configured: registry.configured,
    stored: registry.contracts,
    resetting: registry.resetting,
    saving: registry.saving,
    isRequired,
    toggleRequired,
    hasAnyRequired: effectiveRequired.length > 0,
    selectMode,
    setDraft: (next: ModeContract) => {
      setDraft(next);
      setSaved(false);
      setSavedKind(null);
    },
    appendInput,
    removeInput,
    resetToDefault,
    moveInput,
    moveInputTo,
    removeInputs,
    setInputsRequired,
    addCustomInput,
    renameCustomInput,
    nextReferenceImageId: draft ? nextReferenceImageId(draft.inputs) : null,
    save,
    saveError: currentFailure?.error ?? queue.lastError,
    saved,
    savedKind,
    dirty,
    undo,
    redo,
    canUndo: history.canUndo(mode),
    canRedo: history.canRedo(mode),
    lastChange: changeSummaryFor(history.lastEntry, draft),
    applyToModes: (modes: ReadonlyArray<string>) =>
      draft ? batch.applyToModes(modes, draft) : Promise.resolve(),
    resetModes: batch.resetModes,
    importContracts: (contracts: Array<ModeContract>) =>
      batch.importContracts(contracts, mode, applyFromHistory),
  };
}
