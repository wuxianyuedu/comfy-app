"use client";

// ── 批量应用 / 还原 / 导入（ISSUE #5749 / #5751）──────────────────────
// 这三类动作都写「整份注册表」，串行提交以免多份快照互相覆盖。独立成子 hook
// 让编辑器主 hook 不含这段流程（函数长度硬闸）。

import { useCallback } from "react";

import { upperToken } from "~/lib/upper-token";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

/** 把整表中的某个模式替换为给定草稿（其余保持原顺序）。 */
function replaceMode(contracts: Array<ModeContract>, next: ModeContract): Array<ModeContract> {
  return [...contracts.filter((contract) => contract.mode !== next.mode), next];
}

type RegistryLike = {
  contracts: Array<ModeContract>;
  refetch: () => Promise<unknown>;
  resetToDefault: (mode: string) => Promise<ModeContract | null>;
  save: (contracts: Array<ModeContract>) => Promise<void>;
};

export function useModeContractBatch(registry: RegistryLike) {
  const applyToModes = useCallback(
    async (modes: ReadonlyArray<string>, draft: ModeContract) => {
      if (modes.length === 0) {
        return;
      }
      let accumulated = registry.contracts;
      /* 串行链而非循环 await：既保持「后一份以前一份落盘结果为基线」，
       * 又不踩 no-await-in-loop（每环拿上一环的结果才继续）。 */
      await modes.reduce<Promise<void>>(
        (chain, target) =>
          chain.then(() => {
            const code = upperToken(target);
            if (code === draft.mode) {
              return;
            }
            const copied = { ...draft, mode: code };
            accumulated = replaceMode(accumulated, copied);
            return registry.save(accumulated);
          }),
        Promise.resolve(),
      );
      await registry.refetch();
    },
    [registry],
  );

  const resetModes = useCallback(
    async (modes: ReadonlyArray<string>) => {
      await modes.reduce<Promise<unknown>>(
        (chain, target) => chain.then(() => registry.resetToDefault(target)),
        Promise.resolve<unknown>(undefined),
      );
    },
    [registry],
  );

  const importContracts = useCallback(
    async (
      contracts: Array<ModeContract>,
      mode: string | null,
      onImported: (contract: ModeContract) => void,
    ) => {
      /* 单模式区块里的导入只覆盖当前模式：其它模式即使出现在 JSON 里也不动。 */
      const applicable = mode ? contracts.filter((contract) => contract.mode === mode) : contracts;
      if (applicable.length === 0) {
        return;
      }
      let accumulated = registry.contracts;
      for (const contract of applicable) {
        accumulated = [...accumulated.filter((c) => c.mode !== contract.mode), contract];
      }
      await registry.save(accumulated);
      if (mode) {
        const imported = applicable.find((c) => c.mode === mode);
        if (imported) {
          onImported(imported);
        }
      }
    },
    [registry],
  );

  return { applyToModes, importContracts, resetModes };
}
