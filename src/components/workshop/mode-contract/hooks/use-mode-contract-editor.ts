"use client";

// ── 「模式契约」编辑器：逻辑层（规范 17 §17.2 第②层）────────────────────
// 选模式 → 编辑该模式的统一输入 → 保存注册表。
//
// 两个入口（工坊 / 工作流库）共用这一份逻辑：它们编辑的是同一份注册表，
// 状态机也完全一样，只有「弹窗从哪打开」不同。

import { useCallback } from "react";

import type {
  ModeContract,
  ModeContractCustomConfig,
  ModeContractCustomKind,
  ModeContractInputId,
} from "~/lib/workshop/model-mode-contract";
import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import { upperToken } from "~/lib/upper-token";
import { useModeContractBatch } from "./use-mode-contract-batch";
import { useModeContractDraftInputs } from "./use-mode-contract-draft-inputs";
import { useModeContractDraftState } from "./use-mode-contract-draft-state";
import type { ContractChangeSummary } from "./use-mode-contract-history";
import { useModeContractModes, type NewModeArgs } from "./use-mode-contract-modes";
import { useModeContractSizeSource } from "./use-mode-contract-size-source";
import { useModeContracts } from "./use-mode-contracts";

export type ModeContractEditorController = {
  /** 新增一个自定义口（作者填名 + 选简单类型）。空名不生效。 */
  addCustomInput: (
    label: string,
    kind: ModeContractCustomKind,
    config?: ModeContractCustomConfig,
  ) => void;
  /** 新增一个模式（模式码 + 中文展示名 + 类别），落本机覆盖并经同一条串行链保存。 */
  addMode: (args: NewModeArgs) => Promise<boolean>;
  /** 追加一个输入口（参考图由调用方传 `nextReferenceImageId` 的结果）。 */
  appendInput: (id: ModeContractInputId) => void;
  /** 把当前草稿批量应用到若干模式（#5751）：逐模式入保存队列。 */
  applyToModes: (modes: ReadonlyArray<string>) => Promise<void>;
  canRedo: boolean;
  canUndo: boolean;
  clearModeError: () => void;
  /** 成品配置基准（项目默认）—— 判「已改」用它（服务端现读，改基线即生效）。 */
  configured: Array<ModeContract>;
  /** 删除一个模式（至少保留一个），落本机覆盖。 */
  deleteMode: (mode: string) => Promise<boolean>;
  /** 是否开发检出（正式包没有源码基线，隐藏「保存到项目仓库」出口）。 */
  devCheckout: boolean;
  /** 当前草稿相对生效值有没有待落盘的修改（左栏「未保存」标记；自动保存的依据）。 */
  dirty: boolean;
  /** 当前编辑的契约草稿（null = 未选模式）。 */
  draft: ModeContract | null;
  /** 保存失败、仍留着草稿的模式码（左栏持久标记 + 身份条轻提示）。 */
  failedModes: ReadonlyArray<string>;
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
  /** 模式级操作的忙碌位。 */
  modeBusy: boolean;
  /** 模式级操作失败的人话（null = 无失败）。 */
  modeError: string | null;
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
  /** 改某个模式的中文展示名（当前模式走草稿自动保存，其余走整表保存链）。 */
  renameMode: (mode: string, label: string) => void;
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
  selectMode: (mode: string, explicit?: ModeContract) => void;
  setDraft: (draft: ModeContract) => void;
  /** 批量设置必备 / 可选。 */
  setInputsRequired: (ids: ReadonlyArray<ModeContractInputId>, required: boolean) => void;
  /** 设置尺寸来源（模式级默认；null = 清掉声明，尺寸口由外部传入）。 */
  setSizeSource: (source: SizeSource | null) => void;
  /** 生效注册表（成品配置 + 本机覆盖，逐模式合并）。 */
  stored: Array<ModeContract>;
  /** 切换某个口的「必备」状态。 */
  toggleRequired: (id: ModeContractInputId) => void;
  /** 撤销 / 重做（#5750）：只动本模式草稿，由自动保存落盘。 */
  undo: () => void;
};

export function useModeContractEditor(): ModeContractEditorController {
  const registry = useModeContracts();
  const draftState = useModeContractDraftState(registry);
  const inputs = useModeContractDraftInputs({
    draft: draftState.draft,
    setDraft: draftState.setDraftRaw,
    setSaved: draftState.setSavedRaw,
  });
  /* 批量 / 导入流程独立成子 hook（#5749 / #5751）。 */
  const { setSizeSource } = useModeContractSizeSource({
    setDraft: draftState.setDraftRaw,
    setSaved: draftState.setSavedRaw,
  });
  const batch = useModeContractBatch(
    registry,
    draftState.enqueueRegistryResult,
    draftState.clearFailedModes,
  );
  const { mode, draft } = draftState;
  const modeActions = useModeContractModes({
    activeMode: mode,
    contracts: registry.contracts,
    enqueueRegistry: draftState.enqueueRegistry,
    onSelect: draftState.selectMode,
  });
  const renameMode = useCallback(
    (target: string, label: string) => {
      const trimmed = label.trim();
      if (trimmed === "") {
        return;
      }
      const code = upperToken(target);
      if (code === mode && draft) {
        draftState.setDraft({ ...draft, label: trimmed });
        return;
      }
      void draftState.enqueueRegistry((base) =>
        base.map((contract) =>
          contract.mode === code ? { ...contract, label: trimmed } : contract,
        ),
      );
    },
    [mode, draft, draftState],
  );

  return {
    mode,
    draft,
    failedModes: draftState.failedModes,
    addMode: modeActions.addMode,
    deleteMode: modeActions.deleteMode,
    modeBusy: modeActions.busy,
    modeError: modeActions.error,
    clearModeError: modeActions.clearError,
    renameMode,
    configured: registry.configured,
    devCheckout: registry.devCheckout,
    stored: registry.contracts,
    resetting: registry.resetting,
    saving: registry.saving,
    isRequired: inputs.isRequired,
    toggleRequired: inputs.toggleRequired,
    hasAnyRequired: inputs.hasAnyRequired,
    selectMode: draftState.selectMode,
    setDraft: draftState.setDraft,
    appendInput: inputs.appendInput,
    removeInput: inputs.removeInput,
    resetToDefault: draftState.resetToDefault,
    moveInput: inputs.moveInput,
    moveInputTo: inputs.moveInputTo,
    removeInputs: inputs.removeInputs,
    setInputsRequired: inputs.setInputsRequired,
    setSizeSource,
    addCustomInput: inputs.addCustomInput,
    renameCustomInput: inputs.renameCustomInput,
    nextReferenceImageId: inputs.nextReferenceImageId,
    save: draftState.save,
    saveError: draftState.saveError,
    saved: draftState.saved,
    savedKind: draftState.savedKind,
    dirty: draftState.dirty,
    undo: draftState.undo,
    redo: draftState.redo,
    canUndo: draftState.canUndo,
    canRedo: draftState.canRedo,
    lastChange: draftState.lastChange,
    applyToModes: (modes: ReadonlyArray<string>) =>
      draft ? batch.applyToModes(modes, draft) : Promise.resolve(),
    resetModes: async (modes: ReadonlyArray<string>) => {
      const includesCurrent = mode !== null && modes.some((target) => upperToken(target) === mode);
      const previousDraft = draft;
      /* 批量还原包含当前模式：先把草稿切到成品默认，避免等待落盘期间
       * 800ms 自动保存把待保存的旧草稿又写回来。 */
      if (includesCurrent) {
        const fallback = registry.configured.find((contract) => contract.mode === mode);
        if (fallback) {
          draftState.restoreDraft(fallback);
        }
      }
      try {
        await batch.resetModes(modes);
      } catch (error) {
        if (includesCurrent && previousDraft) {
          draftState.restoreDraft(previousDraft);
        }
        throw error;
      }
    },
    importContracts: (contracts: Array<ModeContract>) =>
      batch.importContracts(contracts, mode, draftState.restoreDraft),
  };
}
