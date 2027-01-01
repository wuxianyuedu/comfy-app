"use client";

/**
 * 设置页「项目回收站」分区的 controller hook（规范 17 §17.2 第②层）：
 * 持 tRPC IO（现状读数 / 恢复 / 清理 / 清空）与进行态，视图层只渲染。
 *
 * 状态读数走 `trash.status`（批次摘要 + 每条清单 + 配额 + 最近一次清理）。
 * 配额三格（天数 / 容量 / 文件数）在设置草稿里，改完走 `commitPrefs` 即时落库 ——
 * 与其它分区的即时自动保存同一条口径。
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { errorText } from "~/lib/error-message";
import { useTRPC } from "~/trpc/react";

export function useTrashSection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<{ kind: "err" | "ok"; text: string } | null>(null);
  const statusQ = useQuery(trpc.trash.status.queryOptions());
  const restoreM = useMutation(trpc.trash.restore.mutationOptions());
  const purgeBatchM = useMutation(trpc.trash.purgeBatch.mutationOptions());
  const purgeAllM = useMutation(trpc.trash.purgeAll.mutationOptions());
  const cleanNowM = useMutation(trpc.trash.cleanNow.mutationOptions());

  const refetch = (): void => {
    void queryClient.invalidateQueries({ queryKey: trpc.trash.status.queryKey() });
  };

  /** 一次动作的结论文案（成功一两句、失败带底层原因）。 */
  const report = (result: { kind: "err" | "ok"; text: string }): void => {
    setMessage(result);
  };

  return {
    batches: statusQ.data?.batches ?? [],
    entries: statusQ.data?.entries ?? [],
    lastClean: statusQ.data?.lastClean ?? null,
    loading: statusQ.isPending,
    error: statusQ.error ? "回收站状态读取失败" : null,
    message,
    busy: restoreM.isPending || purgeBatchM.isPending || purgeAllM.isPending || cleanNowM.isPending,
    refetch,
    restore: async (batchId: string, entryId: string): Promise<void> => {
      try {
        const r = await restoreM.mutateAsync({ batchId, entryId });
        report(
          r.conflict
            ? { kind: "ok", text: `原路径被占，已恢复到 ${r.restoredTo}` }
            : { kind: "ok", text: `已恢复到 ${r.restoredTo}` },
        );
      } catch (error) {
        /* catch 这一支把可读文案交出去就算处置完（界面有可见出口），返回它本身
         * 即合规：不吞成静默失败。 */
        report({ kind: "err", text: errorText(error, "恢复失败") });
        refetch();
        return;
      }
      refetch();
    },
    purgeBatch: async (batchId: string): Promise<void> => {
      try {
        await purgeBatchM.mutateAsync({ batchId });
        report({ kind: "ok", text: "已彻底删除这一批" });
      } catch (error) {
        report({ kind: "err", text: errorText(error, "删除失败") });
        refetch();
        return;
      }
      refetch();
    },
    purgeAll: async (): Promise<void> => {
      try {
        const r = await purgeAllM.mutateAsync();
        report({ kind: "ok", text: `已清空 ${String(r.removedBatches)} 批` });
      } catch (error) {
        report({ kind: "err", text: errorText(error, "清空失败") });
        refetch();
        return;
      }
      refetch();
    },
    cleanNow: async (): Promise<void> => {
      try {
        const r = await cleanNowM.mutateAsync();
        report({
          kind: "ok",
          text:
            r.evicted.length === 0
              ? "没有需要清理的批次"
              : `已清理 ${String(r.evicted.length)} 批，释放 ${String(r.removedBytes)} 字节`,
        });
      } catch (error) {
        report({ kind: "err", text: errorText(error, "清理失败") });
        refetch();
        return;
      }
      refetch();
    },
  };
}

export type TrashSectionController = ReturnType<typeof useTrashSection>;
