"use client";

/**
 * `AssetFolderPickerDialog` — 把资产移动到目录的选择弹窗（ISSUE #4943）。
 * 目录树摊平成带缩进的行列表（`flattenFolderTree` + `indentClass`，与树形
 * 基元同源），「分类根目录」是第一个选项；资产当前所在目录禁选。
 */
import { Folder, FolderInput } from "lucide-react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { indentClass } from "~/components/ui/tree-rows";
import { TruncatedText } from "~/components/ui/truncated-text";
import { cn } from "~/lib/utils";
import { flattenFolderTree, type FolderNode } from "~/lib/media/asset-folders";

export const AssetFolderPickerDialog = ({
  assetCount = 1,
  assetName,
  currentPath,
  onClose,
  onSelect,
  open,
  pending,
  tree,
}: {
  /** 本次移动的资产数（多选批量时 > 1，#5811）。 */
  assetCount?: number;
  assetName: string;
  /** 资产当前所在目录路径（null = 分类根；该选项禁选）。 */
  currentPath: string | null;
  onClose: () => void;
  /** 选择目标目录；返回 true 表示移动成功（弹窗随之关闭）。 */
  onSelect: (path: string) => Promise<boolean>;
  open: boolean;
  pending: boolean;
  /** 当前分类的目录树。 */
  tree: Array<FolderNode>;
}) => {
  const rows = flattenFolderTree(tree);
  const multiple = assetCount > 1;
  const atRoot = !multiple && currentPath === null;
  const choose = async (path: string) => {
    if (pending) {
      return;
    }
    const ok = await onSelect(path);
    if (ok) {
      onClose();
    }
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{multiple ? `移动 ${assetCount} 份资产` : "移动资产"}</DialogTitle>
          <DialogDescription>
            {multiple
              ? `把选中的 ${assetCount} 份资产移动到其他目录（含子目录随资产落位展示）。`
              : `把「${assetName}」移动到其他目录（含其子目录也会随资产落位展示）。`}
          </DialogDescription>
        </DialogHeader>
        <div
          aria-label="选择目标目录"
          className="flex max-h-72 flex-col gap-0.5 overflow-y-auto"
          role="radiogroup"
        >
          <Button
            aria-checked={atRoot}
            className={cn("w-full justify-start", atRoot && "pointer-events-none opacity-50")}
            disabled={pending}
            onClick={() => {
              void choose("");
            }}
            role="radio"
            size="xs"
            variant={atRoot ? "secondary" : "ghost"}
          >
            <Folder aria-hidden className="size-3.5" data-icon="inline-start" />
            分类根目录
          </Button>
          {rows.map((node) => {
            const current = !multiple && node.path === currentPath;
            return (
              <Button
                aria-checked={current}
                className={cn(
                  "w-full justify-start",
                  indentClass(node.depth + 1),
                  current && "pointer-events-none opacity-50",
                )}
                disabled={pending}
                key={node.path}
                onClick={() => {
                  void choose(node.path);
                }}
                role="radio"
                size="xs"
                variant={current ? "secondary" : "ghost"}
              >
                <Folder aria-hidden className="size-3.5" data-icon="inline-start" />
                <TruncatedText className="min-w-0 flex-1 truncate text-left">
                  {node.name}
                </TruncatedText>
              </Button>
            );
          })}
        </div>
        <div className="flex items-center justify-end">
          <Button onClick={onClose} size="xs" variant="outline">
            取消
          </Button>
        </div>
        <p className="text-ink-fainter text-2xs flex items-center gap-1.5">
          <FolderInput aria-hidden className="size-3.5" />
          移动后资产的分类归属不变，只改目录落位。
        </p>
      </DialogContent>
    </Dialog>
  );
};
