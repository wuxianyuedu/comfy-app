"use client";

// ── 模式契约草稿的保存队列（ISSUE #5746）─────────────────────────────
// 自动保存从「当前草稿的一份副作用」改成「每个模式各自持有待保存状态」：
// 切模式只把当前草稿入队、不等待，失败按模式留住草稿，重新选中时可重试；
// 多份草稿串行提交，后一份以前一份落盘结果为基线，避免整表快照互相覆盖。

import { useCallback, useEffect, useRef, useState } from "react";

import { errorMessage } from "~/lib/error-message";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

/** 某个模式一份未落盘成功的草稿：重新选中时据此还原并展示失败原因。 */
export type FailedModeDraft = {
  contract: ModeContract;
  error: string;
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
  const chainRef = useRef<Promise<Array<ModeContract> | null>>(Promise.resolve(null));
  /* 三个依赖都用 ref 取最新值，让 enqueue 的身份稳定 —— 自动保存的去抖
   * effect 依赖它，身份一变就会反复重排定时器。 */
  const saveRef = useRef(saveRegistry);
  useEffect(() => {
    saveRef.current = saveRegistry;
  }, [saveRegistry]);
  const registryRef = useRef(currentRegistry);
  useEffect(() => {
    registryRef.current = currentRegistry;
  }, [currentRegistry]);
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  const enqueue = useCallback((contract: ModeContract) => {
    setLastError(null);
    chainRef.current = chainRef.current.then(async (previousAll) => {
      const base = previousAll ?? registryRef.current;
      const all = [...base.filter((c) => c.mode !== contract.mode), contract];
      try {
        await saveRef.current(all);
        /* updater 必须是纯函数（AST 判据 updater-purity）：不在这里调
         * `Map.delete`，用只读过滤构造新 Map。 */
        setFailedDrafts((prev) =>
          prev.has(contract.mode) ? withoutFailedMode(prev, contract.mode) : prev,
        );
        onSavedRef.current();
        return all;
      } catch (error) {
        const text = errorMessage(error, "保存失败，请稍后重试");
        setFailedDrafts((prev) => new Map(prev).set(contract.mode, { contract, error: text }));
        setLastError(text);
        /* 失败的那份不进基线：后续草稿仍以前一份成功落盘的整表为准，
         * 一份失败不拖垮后面几份的提交。 */
        return base;
      }
    });
    return chainRef.current;
  }, []);

  /** 模式级整表操作（新增 / 删除 / 导入）走同一条串行链，
   *  避免与去抖中的草稿快照互相覆盖、把刚删的模式写回来。 */
  const enqueueRegistry = useCallback(
    (apply: (base: ReadonlyArray<ModeContract>) => Array<ModeContract>) => {
      setLastError(null);
      let succeeded = false;
      chainRef.current = chainRef.current.then(async (previousAll) => {
        const base = previousAll ?? registryRef.current;
        try {
          const all = apply(base);
          await saveRef.current(all);
          succeeded = true;
          onSavedRef.current();
          return all;
        } catch (error) {
          setLastError(errorMessage(error, "保存失败，请稍后重试"));
          return base;
        }
      });
      return chainRef.current.then(() => succeeded);
    },
    [],
  );

  return {
    enqueue,
    enqueueRegistry,
    failedDrafts,
    lastError: lastError ?? (failedDrafts.size > 0 ? "有模式尚未保存成功" : null),
  };
}
