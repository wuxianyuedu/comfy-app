"use client";

// ── 模式级增删改（新增模式 / 删除模式 / 改中文展示名）──────────────────
// 与输入口编辑一样落「自动保存到应用本机」这条链路；保存到项目仓库由
// 「保存到项目仓库」把生效注册表写回基线（开发检出），两边读的是同一份模式清单。

import { useCallback, useState } from "react";

import { upperToken } from "~/lib/upper-token";
import { isModeCode, newModeContract, type ModeContract } from "~/lib/workshop/model-mode-contract";
import type { WorkflowCategory } from "~/lib/workflow/workflow-types";

export type NewModeArgs = {
  category: WorkflowCategory;
  label: string;
  mode: string;
};

export function useModeContractModes({
  activeMode,
  contracts,
  enqueueRegistry,
  onSelect,
}: {
  activeMode: string | null;
  contracts: ReadonlyArray<ModeContract>;
  enqueueRegistry: (
    apply: (base: ReadonlyArray<ModeContract>) => Array<ModeContract>,
  ) => Promise<boolean>;
  onSelect: (mode: string, explicit?: ModeContract) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addMode = useCallback(
    async (args: NewModeArgs): Promise<boolean> => {
      const code = upperToken(args.mode);
      const label = args.label.trim();
      if (!isModeCode(code)) {
        setError("模式码须以字母开头，只含字母 / 数字 / _ / -");
        return false;
      }
      if (label === "") {
        setError("请填写模式名称");
        return false;
      }
      if (contracts.some((contract) => contract.mode === code)) {
        setError(`模式码 ${code} 已存在`);
        return false;
      }
      const created = newModeContract({ ...args, label, mode: code });
      setBusy(true);
      setError(null);
      try {
        const ok = await enqueueRegistry((base) => {
          if (base.some((contract) => contract.mode === code)) {
            throw new Error(`模式码 ${code} 已存在`);
          }
          return [...base, created];
        });
        if (!ok) {
          setError("新增模式失败，请重试");
          return false;
        }
        onSelect(code, created);
        return true;
      } finally {
        setBusy(false);
      }
    },
    [contracts, enqueueRegistry, onSelect],
  );

  const deleteMode = useCallback(
    async (mode: string): Promise<boolean> => {
      if (contracts.length <= 1) {
        setError("至少保留一个模式");
        return false;
      }
      setBusy(true);
      setError(null);
      try {
        const picked: { contract: ModeContract | null } = { contract: null };
        const ok = await enqueueRegistry((base) => {
          if (base.length <= 1) {
            throw new Error("至少保留一个模式");
          }
          const remaining = base.filter((contract) => contract.mode !== mode);
          if (remaining.length === base.length) {
            throw new Error(`找不到模式 ${mode}`);
          }
          if (activeMode === mode) {
            picked.contract = remaining[0] ?? null;
          }
          return remaining;
        });
        if (!ok) {
          setError("删除模式失败，请重试");
          return false;
        }
        if (picked.contract) {
          onSelect(picked.contract.mode, picked.contract);
        }
        return true;
      } finally {
        setBusy(false);
      }
    },
    [activeMode, contracts.length, enqueueRegistry, onSelect],
  );

  return {
    addMode,
    busy,
    deleteMode,
    error,
    clearError: () => {
      setError(null);
    },
  };
}
