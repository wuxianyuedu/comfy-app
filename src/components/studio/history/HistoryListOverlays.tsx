"use client";

import dynamic from "next/dynamic";

import { HistoryDetailModal } from "./HistoryDetailModal";
/* 加入资产库弹窗：行上「加入资产库」打开；归属 / 分类选择 +
   入库 mutation 都在弹窗自己的逻辑里，列表只负责开与关。 */
import { AddToAssetLibraryDialog } from "~/components/studio/assets/AddToAssetLibraryDialog";
/* 执行日志弹窗与队列页同一份：同一条任务的「日志」在两个
 * 入口长得一样、同一份 SSE 流。它经 WorkflowRunRawCliModal 静态拖着
 * react18-json-view（重依赖，§12.19），这里**动态**加载把这条静态边断掉
 * ——工作区入口的静态可达图里不再出现 json-viewer。 */
const QueueTaskLogModal = dynamic(() =>
  import("~/components/studio/queue/QueueTaskLogModal").then((m) => m.QueueTaskLogModal),
);
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import type { HistoryListController } from "./hooks/use-history-list";
import type { TaskItem } from "./history-types";

export const HistoryListOverlays = ({
  c,
  libraryTasks,
  setLibraryTasks,
}: {
  c: HistoryListController;
  libraryTasks: Array<TaskItem>;
  setLibraryTasks: React.Dispatch<React.SetStateAction<Array<TaskItem>>>;
}) => {
  return (
    <>
      <HistoryDetailModal
        detail={c.detail}
        detailError={c.detailError}
        detailId={c.detailId}
        detailLoading={c.detailLoading}
        detailMissing={c.detailMissing}
        modeContracts={c.modeContracts}
        onClose={c.closeDetail}
        onRetryDetail={c.retryDetail}
        workflowIO={c.workflowIO}
      />
      {/* 加入资产库弹窗：单行或选中多条共用。 */}
      <AddToAssetLibraryDialog
        onBatchResult={(result) => {
          c.batch.noteResult({
            action: "加入资产库",
            failed: result.failed.map((failure) => ({
              id: failure.taskId,
              message: failure.message,
              name: failure.taskName,
            })),
            ok: result.ok,
          });
        }}
        onClose={() => {
          setLibraryTasks([]);
        }}
        task={libraryTasks.length === 1 ? (libraryTasks[0] ?? null) : null}
        tasks={libraryTasks.length > 1 ? libraryTasks : null}
      />
      {/* 执行日志弹窗：与队列页同款，按行上的「日志」打开。 */}
      <QueueTaskLogModal onClose={c.closeLog} task={c.logTarget} />
      {/* 删除确认走非阻塞弹窗：原生 confirm() 在内嵌浏览器里
          未被处置会以 0 CPU 卡死同源渲染进程（连 splash.html 都冻结）。 */}
      <ConfirmDialog
        confirmLabel="删除记录与产物"
        danger
        description="将永久删除该任务记录，并删除这条任务对应的产物目录（已生成文件会从磁盘移除，不可恢复）。"
        initialFocus="cancel"
        onClose={c.cancelRemove}
        onConfirm={c.confirmRemove}
        open={c.removeTarget !== null}
        title="删除任务记录与产物"
      />
      {/* 批量删除：会删除任务记录与产物目录；失败项保持选中可重试。 */}
      <ConfirmDialog
        confirmLabel="删除记录与产物"
        danger
        description="将永久删除选中任务的记录，并删除对应产物目录（已生成文件会从磁盘移除，不可恢复）；失败的记录会保持选中，可重试。"
        initialFocus="cancel"
        onClose={c.batch.cancelDelete}
        onConfirm={c.batch.confirmDelete}
        open={c.batch.pendingDelete}
        title={`删除 ${c.selection.count} 条任务记录与产物`}
      />
    </>
  );
};
