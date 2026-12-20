"use client";

// 工作流库批量操作条（#5733）：全选当前筛选 / 清空 / 启用停用 / 下载清单 /
// 导出 JSON / 补模型标签 / 批量删除。删除与标签都先确认，逐条汇总由逻辑层给。

import { useState } from "react";
import { Check, Download, FileJson, Tag, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "~/components/ui/dialog";
import { Toggle } from "~/components/ui/toggle";

import type { WorkflowBatchController } from "./hooks/use-workflow-batch";

export const WorkflowBatchBar = ({
  batch,
  currentIds,
  onExit,
  tags,
}: {
  batch: WorkflowBatchController;
  currentIds: ReadonlyArray<string>;
  onExit: () => void;
  tags: ReadonlyArray<string>;
}) => {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [chosenTags, setChosenTags] = useState<ReadonlyArray<string>>([]);
  const count = batch.selectedIds.size;

  return (
    <>
      <div className="border-border-subtle bg-subtle/40 flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
        <span aria-live="polite" className="text-ink-soft text-2xs" role="status">
          已选 {count} / 当前 {currentIds.length}
        </span>
        <Button
          onClick={() => {
            batch.selectMany(currentIds);
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          全选当前
        </Button>
        <Button
          disabled={count === 0}
          onClick={batch.clear}
          size="xs"
          type="button"
          variant="ghost"
        >
          清空
        </Button>
        <Button
          disabled={count === 0 || batch.busy}
          onClick={() => {
            void batch.setEnabled(true);
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          启用
        </Button>
        <Button
          disabled={count === 0 || batch.busy}
          onClick={() => {
            void batch.setEnabled(false);
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          停用
        </Button>
        <Button
          disabled={count === 0}
          onClick={() => {
            batch.downloadManifest("txt");
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          <Download className="size-3.5" data-icon="inline-start" />
          下载清单
        </Button>
        <Button
          disabled={count === 0}
          onClick={() => {
            batch.downloadManifest("json");
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          <FileJson className="size-3.5" data-icon="inline-start" />
          导出 JSON
        </Button>
        <Button
          disabled={count === 0 || batch.busy || tags.length === 0}
          onClick={() => {
            setTagOpen(true);
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          <Tag className="size-3.5" data-icon="inline-start" />
          打模型标签
        </Button>
        <Button
          disabled={count === 0 || batch.busy}
          onClick={() => {
            setDeleteOpen(true);
          }}
          size="xs"
          type="button"
          variant="destructive"
        >
          <Trash2 className="size-3.5" data-icon="inline-start" />
          删除
        </Button>
        <Button className="ml-auto" onClick={onExit} size="xs" type="button" variant="ghost">
          退出批量选择
        </Button>
      </div>

      <ConfirmDialog
        confirmLabel={`删除 ${String(count)} 条`}
        danger
        description="只删除工作流库里的记录与配置；磁盘上的原始 JSON 文件不受影响。逐条失败会汇总提示。"
        onClose={() => {
          setDeleteOpen(false);
        }}
        onConfirm={() => {
          setDeleteOpen(false);
          void batch.deleteSelected();
        }}
        open={deleteOpen}
        title="批量删除工作流记录？"
      />

      <Dialog
        onOpenChange={(value) => {
          if (!value) {
            setTagOpen(false);
          }
        }}
        open={tagOpen}
      >
        <DialogContent className="max-w-md">
          <DialogTitle>批量补模型标签</DialogTitle>
          <DialogDescription>
            选中的 {count} 条工作流都会并入这些标签（不覆盖原有标签）。
          </DialogDescription>
          <div className="my-4 flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <Toggle
                className="text-2xs h-auto rounded-lg border px-2.5 py-1"
                key={tag}
                onPressedChange={(pressed) => {
                  setChosenTags((previous) =>
                    pressed
                      ? [...new Set([...previous, tag])]
                      : previous.filter((item) => item !== tag),
                  );
                }}
                pressed={chosenTags.includes(tag)}
                size="sm"
                variant="outline"
              >
                {chosenTags.includes(tag) ? (
                  <Check className="size-3" data-icon="inline-start" />
                ) : null}
                {tag}
              </Toggle>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              onClick={() => {
                setTagOpen(false);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              取消
            </Button>
            <Button
              disabled={chosenTags.length === 0 || batch.busy}
              onClick={() => {
                setTagOpen(false);
                void batch.applyTags(chosenTags);
              }}
              size="sm"
              type="button"
            >
              应用到 {count} 条
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

/** 列表头的「批量选择 / 退出批量」开关（#5733）。只渲染按钮本身，
 *  摆放交给调用处（表头把落点徽标与它排成一行，#6560）。 */
export const WorkflowBatchToggle = ({
  onToggle,
  selectionMode,
}: {
  onToggle: () => void;
  selectionMode: boolean;
}) => {
  return (
    <Button className="shrink-0" onClick={onToggle} size="xs" type="button" variant="ghost">
      {selectionMode ? "退出批量选择" : "批量选择"}
    </Button>
  );
};
