"use client";

// ── 模式契约草稿的保存队列（ISSUE #5746）─────────────────────────────
// 自动保存从「当前草稿的一份副作用」改成「每个模式各自持有待保存状态」：
// 切模式只把当前草稿入队、不等待，失败按模式留住草稿，重新选中时可重试；
// 多份草稿串行提交，后一份以前一份落盘结果为基线，避免整表快照互相覆盖。
// 基线同时跟随外部注册表变更失效（还原默认 / 导入 / 其它入口写入），
// 否则一次成功保存后还原某模式，再改别的模式会把旧覆盖写回来。

import { useCallback, useEffect, useRef, useState } from "react";

import { errorMessage } from "~/lib/error-message";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

/** 某个模式一份未落盘成功的草稿：重新选中时据此还原并展示失败原因。 */
export type FailedModeDraft = {
  contract: ModeContract;
  error: string;
};

/** 一次整表操作的结果：失败原因随结果原样返回，调用方据此给用户可见提示。 */
export type RegistrySaveOutcome = {
  error: string | null;
  ok: boolean;
};

/** 去掉某个模式的失败草稿（updater 内只读构造新 Map，不就地 delete）。 */
function withoutFailedMode(
  drafts: Map<string, FailedModeDraft>,
  mode: string,
): Map<string, FailedModeDraft> {
  const next = new Map<string, FailedModeDraft>();
  for (const [key, value] of drafts) {
    if (key !== mode) {
      next.set(key, value);
    }
  }
  return next;
}

export function useModeContractSaveQueue(
  saveRegistry: (contracts: Array<ModeContract>) => Promise<void>,
  currentRegistry: Array<ModeContract>,
  onSaved: () => void,
) {
  const [failedDrafts, setFailedDrafts] = useState<Map<string, FailedModeDraft>>(new Map());
  const [lastError, setLastError] = useState<string | null>(null);

  /* 串行链：每一环拿上一环落盘后的整份注册表当基线。React state 不会在
   * 同一轮 render 里更新，只靠 currentRegistry 会让连续两份草稿互相覆盖
   * （后一份基于旧整表，抹掉前一份刚写入的模式）。 */
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const previousAllRef = useRef<Array<ModeContract> | null>(null);
  /* 三个依赖都用 ref 取最新值，让 enqueue 的身份稳定 —— 自动保存的去抖
   * effect 依赖它，身份一变就会反复重排定时器。 */
  const saveRef = useRef(saveRegistry);
  useEffect(() => {
    saveRef.current = saveRegistry;
  }, [saveRegistry]);
  const registryRef = useRef(currentRegistry);
  const lastRegistryFingerprintRef = useRef(JSON.stringify(currentRegistry));
  useEffect(() => {
    registryRef.current = currentRegistry;
    const fingerprint = JSON.stringify(currentRegistry);
    if (fingerprint === lastRegistryFingerprintRef.current) {
      return;
    }
    lastRegistryFingerprintRef.current = fingerprint;
    /* 注册表在队列之外变了（还原默认 / 导入 / 其它入口写入）：队列缓存的
     * 上一份基线已经过时，下一次入队回落到最新注册表，别把旧覆盖写回来。 */
    if (previousAllRef.current !== null && JSON.stringify(previousAllRef.current) !== fingerprint) {
      previousAllRef.current = null;
    }
  }, [currentRegistry]);
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  const commitBaseline = (all: Array<ModeContract>) => {
    previousAllRef.current = all;
  };

  const enqueue = useCallback((contract: ModeContract) => {
    setLastError(null);
    let result: Array<ModeContract> | null = null;
    chainRef.current = chainRef.current.then(async () => {
      const base = previousAllRef.current ?? registryRef.current;
      const all = [...base.filter((c) => c.mode !== contract.mode), contract];
      try {
        await saveRef.current(all);
        commitBaseline(all);
        /* updater 必须是纯函数（AST 判据 updater-purity）：不在这里调
         * `Map.delete`，用只读过滤构造新 Map。 */
        setFailedDrafts((prev) =>
          prev.has(contract.mode) ? withoutFailedMode(prev, contract.mode) : prev,
        );
        onSavedRef.current();
        result = all;
      } catch (error) {
        /* catch-ignore: 单模式保存失败记入按模式留存的可见错误状态 */
        const text = errorMessage(error, "保存失败，请稍后重试");
        setFailedDrafts((prev) => new Map(prev).set(contract.mode, { contract, error: text }));
        setLastError(text);
        /* 失败的那份不进基线：后续草稿仍以前一份成功落盘的整表为准，
         * 一份失败不拖垮后面几份的提交。 */
        result = base;
      }
    });
    return chainRef.current.then(() => result);
  }, []);

  /** 模式级整表操作（批量应用 / 批量还原 / 新增 / 删除 / 导入）走同一条串行链，
   *  避免与去抖中的草稿快照互相覆盖、把刚删 / 刚还原的模式写回来。 */
  const enqueueRegistryResult = useCallback(
    (apply: (base: ReadonlyArray<ModeContract>) => Array<ModeContract>) => {
      setLastError(null);
      let outcome: RegistrySaveOutcome = { ok: true, error: null };
      chainRef.current = chainRef.current.then(async () => {
        const base = previousAllRef.current ?? registryRef.current;
        try {
          const all = apply(base);
          await saveRef.current(all);
          commitBaseline(all);
          onSavedRef.current();
          outcome = { ok: true, error: null };
        } catch (error) {
          /* catch-ignore: 整表保存失败转为可见错误返回值，不上抛 */
          const text = errorMessage(error, "保存失败，请稍后重试");
          setLastError(text);
          outcome = { ok: false, error: text };
        }
      });
      return chainRef.current.then(() => outcome);
    },
    [],
  );

  const enqueueRegistry = useCallback(
    async (apply: (base: ReadonlyArray<ModeContract>) => Array<ModeContract>) => {
      const outcome = await enqueueRegistryResult(apply);
      return outcome.ok;
    },
    [enqueueRegistryResult],
  );

  /** 清掉若干模式的失败草稿（批量还原成功后，这些模式不再保留旧失败草稿）。 */
  const clearFailedModes = useCallback((modes: ReadonlyArray<string>) => {
    const targets = new Set(modes);
    setFailedDrafts((prev) => {
      let changed = false;
      const next = new Map<string, FailedModeDraft>();
      for (const [key, value] of prev) {
        if (targets.has(key)) {
          changed = true;
        } else {
          next.set(key, value);
        }
      }
      return changed ? next : prev;
    });
    setLastError(null);
  }, []);

  return {
    clearFailedModes,
    enqueue,
    enqueueRegistry,
    enqueueRegistryResult,
    failedDrafts,
    lastError,
  };
}
