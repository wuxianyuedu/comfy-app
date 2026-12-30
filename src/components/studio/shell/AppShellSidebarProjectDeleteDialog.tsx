"use client";

// 侧栏「项目」行右键菜单触发的删除确认框：文案与项目页 / 「所有项目」屏同族 ——
// 侧栏行可能是服务端-only 行，这里按「本地+服务端一并删」的口径写；确认后等待
// 删除结果，失败保留对话框并给出原因，成功才关闭并提示。

import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { useToast } from "../panels/ToastProvider";

export const AppShellSidebarProjectDeleteDialog = ({
  deleteError,
  deleting,
  onCancel,
  onDeleted,
  onDeleteProject,
  onError,
  onPendingChange,
  target,
}: {
  deleteError: string | null;
  deleting: boolean;
  onCancel: () => void;
  onDeleted: () => void;
  // oxlint-disable-next-line typescript/no-invalid-void-type -- 兼容同步上层回调与异步删除结果
  onDeleteProject?: ((id: string) => Promise<boolean> | void) | undefined;
  onError: (message: string | null) => void;
  onPendingChange: (pending: boolean) => void;
  target: { id: string; name: string };
}) => {
  const toast = useToast();
  const handleConfirm = () => {
    onError(null);
    const result = onDeleteProject?.(target.id);
    if (result instanceof Promise) {
      onPendingChange(true);
      void result
        .then((ok) => {
          if (ok === false) {
            onError("删除失败，请检查网络或稍后重试");
            return;
          }
          onDeleted();
          toast.success(`已删除项目「${target.name}」`);
        })
        .catch((error: unknown) => {
          onError(error instanceof Error ? error.message : "删除失败，请稍后重试");
        })
        .finally(() => {
          onPendingChange(false);
        });
      return;
    }
    onDeleted();
    toast.success(`已删除项目「${target.name}」`);
  };

  return (
    <ConfirmDialog
      cancelLabel="取消"
      confirmLabel="删除项目"
      danger
      description={`即将永久删除「${target.name || "未命名项目"}」。\n该操作不可撤销：画布内的节点与连线、生成任务、成片与工坊内容（含磁盘产物）、系列归属等将一并永久删除。${deleteError === null ? "" : `\n删除失败：${deleteError}`}`}
      initialFocus="cancel"
      onClose={onCancel}
      onConfirm={handleConfirm}
      open
      pending={deleting}
      title="删除此画布项目？"
    />
  );
};
