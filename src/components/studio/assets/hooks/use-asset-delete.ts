"use client";
/* sequential-await: 批量删除串行逐条（SQLite 单写者），逐条汇总成败不能并发吞错 */

/**
 * 资产库删除逻辑层（单删确认 + 批量串行删除）：从 `useAssetLibrary` 拆出，
 * 守住视图热点「hook 本体 ≤200 行」；批量在飞期间防重入、逐条点名失败并出结果条。
 */
import { useCallback, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { runAsyncAction } from "~/lib/async-action";
import { errorText } from "~/lib/error-message";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";
import { useTRPC } from "~/trpc/react";

import { useToast } from "../../panels/ToastProvider";

/** 批量动作结果条：逐条点名失败，与历史页 `HistoryBatchReport` 同一口径。 */
export type AssetBatchReport = {
  action: string;
  failed: Array<{ id: string; message: string; name: string }>;
  ok: number;
};

export function useAssetDelete(args: {
  items: ReadonlyArray<{ id: string; name: string }>;
  refresh: () => void;
}) {
  const { items, refresh } = args;
  const trpc = useTRPC();
  const toast = useToast();
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const deleteMutation = useMutation(trpc.asset.delete.mutationOptions());

  /** 单删确认：成功返回被删 id（供选择集只移除成功项），失败 / 无目标返回 null。 */
  const confirmRemove = useCallback(async (): Promise<string | null> => {
    const id = removeTarget;
    if (id === null) {
      return null;
    }
    setRemoveTarget(null);
    const result = await runAsyncAction(
      async () => {
        await deleteMutation.mutateAsync({ id });
        return { ok: true as const };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
        failureText: "删除资产失败",
        successText: "已删除资产",
      },
    );
    refresh();
    return result.ok ? id : null;
  }, [deleteMutation, refresh, removeTarget, toast]);

  /* 在飞门禁 + 串行逐条 + 逐条点名失败 + 结果条。 */
  const removingManyAction = useBusyAction();
  const removingManyLock = useReentrancyLock();
  const [batchReport, setBatchReport] = useState<AssetBatchReport | null>(null);
  const nameOf = useCallback(
    (id: string): string => items.find((item) => item.id === id)?.name ?? id,
    [items],
  );

  /** 批量删除：串行逐条，返回**成功删除的 id 列表**（失败项保留，供选择集只移除成功项，）。 */
  const confirmRemoveMany = useCallback(
    async (ids: ReadonlyArray<string>): Promise<Array<string>> => {
      if (ids.length === 0 || removingManyLock.isLocked()) {
        return [];
      }
      if (!removingManyLock.tryEnter()) {
        return []; // 在飞期间重入 no-op
      }
      const removed: Array<string> = [];
      try {
        await removingManyAction.run(async () => {
          let ok = 0;
          const failed: AssetBatchReport["failed"] = [];
          for (const id of ids) {
            try {
              await deleteMutation.mutateAsync({ id });
              ok += 1;
              removed.push(id);
            } catch (error) {
              /* catch-ignore: 单条删除失败已收集到 failed 并在结果条逐条点名，不中断其余条目 */
              failed.push({ id, message: errorText(error, "删除失败"), name: nameOf(id) });
            }
          }
          refresh();
          if (ok > 0) {
            toast.info(`已删除 ${String(ok)} 份资产`);
          }
          if (failed.length > 0) {
            toast.error(
              `${String(failed.length)} 份资产删除失败：${failed.map((f) => `${f.name}（${f.message}）`).join("、")}`,
            );
          }
          setBatchReport({ action: "删除资产", failed, ok });
        });
      } finally {
        removingManyLock.exit();
      }
      return removed;
    },
    [deleteMutation, nameOf, refresh, removingManyAction, removingManyLock, toast],
  );

  return {
    batchReport,
    cancelRemove: useCallback(() => {
      setRemoveTarget(null);
    }, []),
    confirmRemove,
    confirmRemoveMany,
    deleting: deleteMutation.isPending,
    openRemove: useCallback((id: string) => {
      setRemoveTarget(id);
    }, []),
    removeTarget,
    removingMany: removingManyAction.busy,
  };
}
