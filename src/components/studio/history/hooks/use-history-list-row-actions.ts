"use client";

// ── 历史列表的行级动作（打开输出目录 / 复制全部参数 JSON）──────────────────
// 从 useHistoryList 拆出：目录 / 复制都复用队列页同一份实现。

import { useCallback } from "react";
import type { useQueryClient } from "@tanstack/react-query";

import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
/* 输出目录 / 复制去重投：与队列页同一份实现 ——
 * 目录走 `revealTaskFolder`（comfyapp:// 深链 + 失败文案单一出处），
 * 复制走 `useCopyResult`；复制的载荷是**全量参数 JSON**（详情接口
 * 现取 + 与详情弹窗同一套派生），不再是只有三列的行内文本。 */
import { revealTaskFolder } from "~/lib/history-detail-actions";
import { useCopyResult } from "~/components/ui/use-copy-feedback";
import { useItemAction } from "~/components/ui/use-item-action";
import type { useTRPC } from "~/trpc/react";

import { buildReprintPayload } from "../history-detail-derive";
import type { TaskItem } from "../history-types";

export function useHistoryListRowActions(args: {
  queryClient: ReturnType<typeof useQueryClient>;
  report: ActionReport;
  trpc: ReturnType<typeof useTRPC>;
}) {
  const { queryClient, report, trpc } = args;
  /* 行级动作：目录 / 复制 / 日志都复用队列页同一份实现。 */
  const rowAction = useItemAction();
  const copyText = useCopyResult();

  const openFolder = useCallback(
    async (task: TaskItem) => {
      await rowAction.run(task.id, async () => {
        /* 成败与文案都由 `revealTaskFolder` 的 `{ ok, detail }` 表达（与队列页
         * 同一口径），这里不重复抄一份成功/失败判断。 */
        const result = await revealTaskFolder(task.id);
        await runAsyncAction(() => Promise.resolve(result), {
          report,
          failureText: "未能打开输出目录，可在任务详情里复制文件路径",
        });
      });
    },
    [report, rowAction],
  );

  const copyForReprint = useCallback(
    async (task: TaskItem) => {
      await rowAction.run(task.id, async () => {
        await runAsyncAction(
          async () => {
            /* 全量参数在详情接口里（task.list 的行只有提示词/工作流/类型三列，
             * 已知边界）。复制那一刻现取详情 + 模式契约，按详情
             * 弹窗同一套派生（buildReprintPayload）折成 JSON —— 复制走的与用户
             * 在详情里看到的参数表一字不差。 */
            const taskDetail = await queryClient.fetchQuery(
              trpc.task.detail.queryOptions({ id: task.id }),
            );
            const contractsData = await queryClient.fetchQuery(
              trpc.llm.modeContractsGet.queryOptions(),
            );
            const payload = buildReprintPayload({
              detail: taskDetail,
              mode: taskDetail.type,
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
              contracts: contractsData.contracts ?? null,
            });
            const copied = await copyText(JSON.stringify(payload, null, 2));
            if (!copied) {
              throw new Error("copy rejected");
            }
            return { ok: true as const };
          },
          {
            report,
            failureText: "复制失败，请检查是否允许访问剪贴板",
            successText: "已复制全部参数 JSON —— 到「测试模型」切到 JSON 输入粘贴即可重跑",
          },
        );
      });
    },
    [copyText, queryClient, report, rowAction, trpc],
  );

  const isRowBusy = useCallback((id: string) => rowAction.isBusy(id), [rowAction]);

  return { openFolder, copyForReprint, copyText, isRowBusy };
}
