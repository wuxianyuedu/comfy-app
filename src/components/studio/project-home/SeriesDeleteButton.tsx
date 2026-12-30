"use client";

// 删除按钮 + 二次确认：确认后等待删除结果，失败保留对话框并给出原因，成功才关闭。

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { errorText } from "~/lib/error-message";

export const SeriesDeleteButton = ({
  description,
  onDelete,
  title,
}: {
  description: string;
  onDelete: () => Promise<void> | void;
  title: string;
}) => {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setPending(true);
    setDeleteError(null);
    try {
      await onDelete();
      setOpen(false);
    } catch (error) {
      /* catch-ignore: 失败原因展示在确认框内并保留对话框供重试 */
      setDeleteError(errorText(error, "删除失败"));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <Button
        className="text-destructive h-7 px-2 text-xs"
        onClick={() => {
          setDeleteError(null);
          setOpen(true);
        }}
        variant="ghost"
      >
        删除
      </Button>
      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="删除"
        danger
        description={
          deleteError === null ? description : `${description}\n删除失败：${deleteError}`
        }
        initialFocus="cancel"
        onClose={() => {
          if (!pending) {
            setOpen(false);
            setDeleteError(null);
          }
        }}
        onConfirm={() => {
          void handleConfirm();
        }}
        open={open}
        pending={pending}
        title={title}
      />
    </>
  );
};
