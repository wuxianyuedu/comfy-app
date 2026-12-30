"use client";

// ── 批量应用 / 还原 / 导入 ─────────────────────────────────────────────
// 三类动作都写「整份注册表」，且统一走草稿保存队列的串行链与基线 —— 与自动保存
// 排队、不各自拿快照互相覆盖；失败抛给调用方（导航 / JSON 面板）做可见提示。

import { useCallback } from "react";

import { upperToken } from "~/lib/upper-token";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

import type { RegistrySaveOutcome } from "./use-mode-contract-save-queue";

/** 把整表中的某个模式替换为给定草稿（其余保持原顺序）。 */
function replaceMode(contracts: Array<ModeContract>, next: ModeContract): Array<ModeContract> {
  return [...contracts.filter((contract) => contract.mode !== next.mode), next];
}

type RegistryLike = {
  configured: ReadonlyArray<ModeContract>;
  refetch: () => Promise<unknown>;
};

type EnqueueRegistryResult = (
  apply: (base: ReadonlyArray<ModeContract>) => Array<ModeContract>,
) => Promise<RegistrySaveOutcome>;

export function useModeContractBatch(
  registry: RegistryLike,
  enqueueRegistryResult: EnqueueRegistryResult,
  clearFailedModes: (modes: ReadonlyArray<string>) => void,
) {
  const applyToModes = useCallback(
    async (modes: ReadonlyArray<string>, draft: ModeContract) => {
      const targets = new Set<string>();
      for (const mode of modes) {
        const code = upperToken(mode);
        if (code !== draft.mode) {
          targets.add(code);
        }
      }
      if (targets.size === 0) {
        return;
      }
      const outcome = await enqueueRegistryResult((base) =>
        base.map((contract) =>
          targets.has(contract.mode) ? { ...draft, mode: contract.mode } : contract,
        ),
      );
      if (!outcome.ok) {
        throw new Error(outcome.error ?? "批量应用失败，请重试");
      }
      await registry.refetch();
    },
    [enqueueRegistryResult, registry],
  );

  const resetModes = useCallback(
    async (modes: ReadonlyArray<string>) => {
      const targets = new Set(modes.map((mode) => upperToken(mode)));
      if (targets.size === 0) {
        return;
      }
      const fallbackByMode = new Map<string, ModeContract>();
      for (const item of registry.configured) {
        if (targets.has(item.mode)) {
          fallbackByMode.set(item.mode, item);
        }
      }
      const outcome = await enqueueRegistryResult((base) => {
        const next: Array<ModeContract> = [];
        for (const contract of base) {
          if (!targets.has(contract.mode)) {
            next.push(contract);
            continue;
          }
          /* 还原默认 = 回落成品配置；用户新增的模式没有默认项，整条移除。 */
          const fallback = fallbackByMode.get(contract.mode);
          if (fallback) {
            next.push(fallback);
          }
        }
        return next;
      });
      if (!outcome.ok) {
        throw new Error(outcome.error ?? "批量还原失败，请重试");
      }
      clearFailedModes([...targets]);
      await registry.refetch();
    },
    [clearFailedModes, enqueueRegistryResult, registry],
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
      const outcome = await enqueueRegistryResult((base) => {
        let next: Array<ModeContract> = [...base];
        for (const contract of applicable) {
          next = replaceMode(next, contract);
        }
        return next;
      });
      if (!outcome.ok) {
        throw new Error(outcome.error ?? "导入失败，请重试");
      }
      if (mode) {
        const imported = applicable.find((c) => c.mode === mode);
        if (imported) {
          onImported(imported);
        }
      }
      await registry.refetch();
    },
    [enqueueRegistryResult, registry],
  );

  return { applyToModes, importContracts, resetModes };
}
