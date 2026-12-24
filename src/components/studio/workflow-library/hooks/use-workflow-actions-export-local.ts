"use client";

/** 从 `useWorkflowActions` 拆出的转本地编辑副本回调与同名冲突对话。 */
import { useCallback, useState } from "react";
import type { useQueryClient } from "@tanstack/react-query";
import type { useTRPC } from "~/trpc/react";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import type {
  LocalConflictChoice,
  LocalConflictDialogState,
  UseWorkflowActionsArgs,
} from "./use-workflow-online-copy";

type WorkflowActionExportLocalArgs = {
  exportMut: UseWorkflowActionsArgs["exportMut"];
  load: UseWorkflowActionsArgs["load"];
  queryClient: ReturnType<typeof useQueryClient>;
  report: ActionReport;
  runExportLocal: UseWorkflowActionsArgs["runExportLocal"];
  trpc: ReturnType<typeof useTRPC>;
};

export function useWorkflowActionsExportLocal(args: WorkflowActionExportLocalArgs) {
  const { exportMut, load, queryClient, report, runExportLocal, trpc } = args;
  const [conflictDialog, setConflictDialog] = useState<LocalConflictDialogState | null>(null);

  /** 在线行一键转本地编辑副本：复制语义 —— 在线行原地不动。
   *  先查同名本地磁盘行：有冲突则打开差异对比弹窗，由用户选择取消 / 覆盖 / 另存为新名；
   *  无冲突保持原有转本地行为。 */
  const handleExportForLocalEdit = useCallback(
    async (id: string, name: string) => {
      await runExportLocal(id, async () => {
        const check = await queryClient.fetchQuery(
          trpc.workflow.localConflicts.queryOptions({ id }),
        );
        if (check.hasConflicts) {
          setConflictDialog({ conflicts: check.conflicts, id, name });
          return;
        }
        const result = await runAsyncAction(() => exportMut.mutateAsync({ id }), {
          report,
          failureText: "转本地失败",
          successText: `已转本地编辑副本：${name}（ComfyUI 工作流目录）`,
        });
        if (result.ok) {
          void load();
        }
      });
    },
    [runExportLocal, queryClient, trpc, exportMut, report, load],
  );

  /** 冲突窗口三分支：取消 / 覆盖既有本地行 / 另存为新名（不覆盖、不重复）。 */
  const resolveConflict = useCallback(
    async (choice: LocalConflictChoice) => {
      const dialog = conflictDialog;
      setConflictDialog(null);
      if (dialog === null || choice === "cancel") {
        return;
      }
      await runExportLocal(dialog.id, async () => {
        const result = await runAsyncAction(
          () => exportMut.mutateAsync({ id: dialog.id, mode: choice }),
          {
            report,
            failureText: "转本地失败",
            successText:
              choice === "overwrite"
                ? `已覆盖本地同名工作流：${dialog.name}`
                : "已另存为新名转本地",
          },
        );
        if (result.ok) {
          void load();
        }
      });
    },
    [conflictDialog, runExportLocal, exportMut, report, load],
  );

  const closeConflict = useCallback(() => {
    setConflictDialog(null);
  }, []);

  return { conflictDialog, resolveConflict, closeConflict, handleExportForLocalEdit };
}
