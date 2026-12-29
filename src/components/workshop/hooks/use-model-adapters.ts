"use client";

// ── 工坊「模型适配」：逻辑层（规范 17 §17.2 第②层）────────────────────────
// 列出设置页配置的远端模型（image / video 类），按模型读取/保存「工坊模式
// 适配器存档」—— 每模式一份字段映射（统一输入 → 请求体字段名 + 产物字段
// 路径）。端点是模型级配置，与模式无关：#3656 起在「设置 → 远程模型」的
// 接口端点下拉配置，#3631 起本页不再读、不再写、也不显示它（保存入参省略
// 这格，服务端保住既有值）。
// 视图（ModelAdaptersView）只渲染 + 上抛，不直接出现 api.*。

import type React from "react";

import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import type { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";

import type {
  AdapterCandidate,
  AdapterPendingAction,
  AdapterSummary,
} from "./use-model-adapters-types";
import { useModelAdaptersActions } from "./use-model-adapters-actions";
import { useModelAdaptersState } from "./use-model-adapters-state";

export type {
  AdapterCandidate,
  AdapterPendingAction,
  AdapterSummary,
} from "./use-model-adapters-types";

export type ModelAdaptersController = {
  /** 当前模型的适配存档读取失败原因；null = 没失败。 */
  adaptersError: string | null;
  /** 当前模型的适配存档是否仍在加载。 */
  adaptersLoading: boolean;
  /** 给选中模型追加一个模式的适配器草稿（预填该模式的默认输入清单）。 */
  addMode: (mode: string) => void;
  /** 本页缓存里有未保存改动的模型（跨模型复制覆盖提示用）。 */
  cachedDirtyModels: (models: Array<string>) => Array<string>;
  /** 取消待确认动作（#5761）。 */
  cancelPending: () => void;
  /** 可配置适配器的远端模型（kind=image / video）。 */
  candidates: Array<AdapterCandidate>;
  /** 当前草稿相对已保存基线是否有改动（#5770）。 */
  dirty: boolean;
  /** 放弃未保存改动并执行待确认动作（#5761）。 */
  discardPending: () => void;
  /** 当前选中模型的适配器草稿（选中变化时自动播种）。 */
  draft: Array<RemoteModeAdapter>;
  /** 远端模型配置读取失败的可读原因（#6096：读失败 ≠ 你还没有远端模型）。null = 没失败。 */
  error: string | null;
  /** 跨模型复制后清目标缓存并失效目标详情 / 概览查询。 */
  invalidateAdapters: (models: Array<string>) => Promise<void>;
  loading: boolean;
  message: { kind: "ok" | "err"; retry?: "save" | "saveOfficial"; text: string } | null;
  /** 模式契约注册表（每种模式的统一输入）。 */
  modeContracts: ReturnType<typeof useModeContracts>;
  /** 当前检出能否写官方预制（正式包没有源码基线，藏起那颗按钮）。 */
  officialEditable: boolean;
  /** 保存为官方预制的忙碌位（与 DB 保存各自独立）。 */
  officialSaving: boolean;
  /** 切模型 / 还原默认的待确认动作（#5761）。 */
  pendingAction: AdapterPendingAction | null;
  /** 还原默认：请求二次确认（#5761/#5770）。 */
  reset: () => void;
  /** 重试读取远端模型配置（#6096 错误态出口）。 */
  retry: () => void;
  save: () => Promise<boolean>;
  /** 把当前草稿写进入库官方基线（开发期显式动作，随代码提交才随包分发）。 */
  /** 当前模型已保存的生效基线（#5761/#5770/#5767 diff 用）。 */
  savedBaseline: Array<RemoteModeAdapter>;
  saveOfficial: () => Promise<void>;
  /** 保存后继续执行待确认动作（#5761）。 */
  savePending: () => Promise<void>;
  saving: boolean;
  selectedModel: string;
  selectModel: (name: string) => void;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  /** 各模型已配置的适配器概览（「已配」标记；保存后自动刷新）。 */
  summary: Array<AdapterSummary>;
};

export function useModelAdapters(): ModelAdaptersController {
  /* 状态 / 查询与动作各自成子 hook，这里只做接线并把返回字段收成同一个
   * controller 形状（视图无感）。 */
  const state = useModelAdaptersState();
  const actions = useModelAdaptersActions(state);

  return {
    adaptersError: state.adaptersError,
    adaptersLoading: state.adaptersLoading,
    addMode: actions.addMode,
    cancelPending: actions.cancelPending,
    cachedDirtyModels: state.cachedDirtyModels,
    candidates: state.candidates,
    dirty: state.dirty,
    discardPending: actions.discardPending,
    draft: state.draft,
    error: state.error,
    invalidateAdapters: state.invalidateAdapters,
    loading: state.loading,
    message: state.message,
    modeContracts: state.modeContracts,
    officialEditable: state.officialEditable,
    officialSaving: actions.officialSaving,
    pendingAction: state.pendingAction,
    reset: actions.reset,
    retry: state.retry,
    save: actions.save,
    saveOfficial: actions.saveOfficial,
    savePending: actions.savePending,
    saving: state.saveBusy.busy,
    selectedModel: state.selectedModel,
    selectModel: actions.selectModel,
    setDraft: state.setDraft,
    savedBaseline: state.baseline,
    summary: state.summary,
  };
}
