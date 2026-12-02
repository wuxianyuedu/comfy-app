"use client";

/**
 * 转本地同名冲突差异对比窗口（ISSUE #5659）：云端/官方行「转本地」时，
 * 若本机磁盘已有同名工作流，先把两份配置差异摆出来，由用户明确选择
 * 「覆盖 / 另存为新名 / 取消」，默认不覆盖、不丢本地原有内容。
 * 纯展示 + 触发；差异数据来自服务端 `workflow.localConflicts`（§17）。
 */
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { displayValue } from "~/lib/display-value";
import type { WorkflowDiffCategory, WorkflowDiffEntry } from "~/lib/workflow/workflow-local-diff";

import type { LocalConflict } from "../hooks/use-workflow-actions";

const CATEGORY_LABELS: Record<WorkflowDiffCategory, string> = {
  taskType: "任务类型 / 模式档",
  modes: "模式配置",
  "io-param": "对外参数",
  "io-wiring": "连线 / 输出",
  config: "关键配置",
  raw: "RAW 图",
};

function categoryLabel(category: WorkflowDiffCategory): string {
  return CATEGORY_LABELS[category] ?? category;
}

export type LocalConflictDialogProps = {
  conflicts: Array<LocalConflict>;
  name: string;
  onCancel: () => void;
  onOverwrite: () => void;
  onRename: () => void;
  open: boolean;
};

export function LocalConflictDialog({
  conflicts,
  name,
  onCancel,
  onOverwrite,
  onRename,
  open,
}: LocalConflictDialogProps) {
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      open={open}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>本地已存在同名工作流</DialogTitle>
          <DialogDescription>
            磁盘已有同名「{name}」。转本地前请对比两份配置差异，明确选择：
            <strong>覆盖</strong>既有本地（不产生第二条；明确确认后覆盖）、
            <strong>另存为新名</strong>
            （不覆盖、不丢内容）或<strong>取消</strong>。默认不覆盖。
          </DialogDescription>
        </DialogHeader>
        <div className={`${EMBEDDED_SCROLL_MAX_HEIGHT} overflow-y-auto`}>
          {conflicts.length === 0 ? (
            <p className="text-muted-foreground text-sm">未发现配置差异。</p>
          ) : (
            conflicts.map((conflict) => (
              <section className="mb-4 rounded-md border p-3" key={conflict.template.id}>
                <h3 className="mb-2 text-sm font-semibold">
                  本地：{conflict.template.name}
                  {conflict.template.sourcePath !== null &&
                    conflict.template.sourcePath !== undefined && (
                      <span className="text-muted-foreground ml-2 text-xs">
                        磁盘 · {conflict.template.sourcePath}
                      </span>
                    )}
                </h3>
                <p className="text-muted-foreground mb-2 text-xs">
                  共 {conflict.diff.differences.length} 处差异
                  {!conflict.diff.hasDifferences && " · 配置一致"}
                </p>
                {conflict.diff.differences.length > 0 && (
                  <DiffTable entries={conflict.diff.differences} />
                )}
              </section>
            ))
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-end">
          <Button onClick={onCancel} variant="outline">
            取消
          </Button>
          <Button onClick={onRename} variant="outline">
            另存为新名
          </Button>
          <Button onClick={onOverwrite} variant="destructive">
            覆盖本地
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DiffTable({ entries }: { entries: Array<WorkflowDiffEntry> }) {
  return (
    <Table className="text-xs">
      <TableHeader>
        <TableRow className="text-muted-foreground text-left">
          <TableHead className="py-1 pr-2">分类</TableHead>
          <TableHead className="py-1 pr-2">变更</TableHead>
          <TableHead className="py-1 pr-2">位置</TableHead>
          <TableHead className="py-1 pr-2">本地</TableHead>
          <TableHead className="py-1">转本地来源</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry, index) => (
          <TableRow className="align-top" key={`${entry.category}-${entry.key}-${index}`}>
            <TableCell className="py-1 pr-2 whitespace-nowrap">
              {categoryLabel(entry.category)}
            </TableCell>
            <TableCell className="py-1 pr-2 whitespace-nowrap">{entry.change}</TableCell>
            <TableCell className="py-1 pr-2 break-all">{entry.key}</TableCell>
            <TableCell className="text-muted-foreground py-1 pr-2 break-all">
              {displayValue(entry.left)}
            </TableCell>
            <TableCell className="text-muted-foreground py-1 break-all">
              {displayValue(entry.right)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
