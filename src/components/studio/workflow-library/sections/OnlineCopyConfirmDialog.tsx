"use client";

import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import type { WorkflowJsonDiff } from "~/lib/workflow/workflow-json-diff";

export type OnlineCopyConfirmState = {
  diff: WorkflowJsonDiff | null;
  id: string;
  name: string;
  origin: "official" | "cloud";
  target: {
    id: string;
    name: string;
    origin: "official" | "cloud";
    updatedAt?: Date | string | null;
  };
};

type Props = {
  onCancel: () => void;
  onCreateNew: () => void;
  onOverwrite: () => void;
  open: boolean;
  state: OnlineCopyConfirmState | null;
};

function diffSummary(diff: WorkflowJsonDiff | null): string {
  if (!diff) {
    return "无法读取差异（目标或来源缺少可对比内容）。";
  }
  return `节点：新增 ${diff.added.length} · 删除 ${diff.removed.length} · 改动 ${diff.changed.length}；顶层连线差异 ${diff.linkChanges.length}`;
}

export const OnlineCopyConfirmDialog = ({
  open,
  state,
  onCancel,
  onOverwrite,
  onCreateNew,
}: Props) => {
  const [showDiff, setShowDiff] = useState(false);
  if (!state) {
    return null;
  }
  const originLabel = state.origin === "official" ? "官方版" : "云端版";
  const diff = state.diff;
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
        }
      }}
      open={open}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>确认覆盖同名{originLabel}？</DialogTitle>
          <DialogDescription>
            「{state.name}」已存在同名{originLabel}（目标：{state.target.name}
            ）。本次操作不会修改本地磁盘行；请选择如何处理在线目标。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="rounded-md border p-3 text-sm">
            <p>
              <span className="text-ink-muted">目标来源：</span>
              {originLabel}
            </p>
            <p>
              <span className="text-ink-muted">目标名称：</span>
              {state.target.name}
            </p>
            <p>
              <span className="text-ink-muted">差异摘要：</span>
              {diffSummary(diff)}
            </p>
          </div>

          <Button
            className="w-fit"
            onClick={() => {
              setShowDiff((v) => !v);
            }}
            size="sm"
            variant="outline"
          >
            {showDiff ? "收起差异" : "查看差异"}
          </Button>

          {showDiff && diff && (
            <div
              className={`${EMBEDDED_SCROLL_MAX_HEIGHT} overflow-y-auto rounded-md border p-3 text-xs`}
            >
              <p className="font-medium">节点变更</p>
              {diff.added.map((n) => (
                <p className="text-ink-soft" key={`a-${n.id}`}>
                  + {n.id} {n.type ?? ""} {n.title ?? ""}
                </p>
              ))}
              {diff.removed.map((n) => (
                <p className="text-ink-soft" key={`r-${n.id}`}>
                  − {n.id} {n.type ?? ""} {n.title ?? ""}
                </p>
              ))}
              {diff.changed.map((n) => (
                <div className="border-border mt-1 rounded border p-2" key={`c-${n.id}`}>
                  <p>
                    ~ {n.titleAfter ?? n.id}
                    {n.beforeType === n.afterType
                      ? ""
                      : ` · ${n.beforeType ?? "（无）"} → ${n.afterType ?? "（无）"}`}
                  </p>
                  {n.widgets.map((w) => (
                    <p className="text-ink-faint" key={w.slot}>
                      {w.slot}: {String(w.before)} → {String(w.after)}
                    </p>
                  ))}
                </div>
              ))}
              <p className="mt-2 font-medium">顶层连线差异 {diff.linkChanges.length}</p>
              {diff.linkChanges.map((l) => (
                <p className="text-ink-faint" key={`${String(l.id)}-${l.kind}`}>
                  {String(l.id)} {l.kind}
                </p>
              ))}
              {diff.added.length === 0 &&
                diff.removed.length === 0 &&
                diff.changed.length === 0 &&
                diff.linkChanges.length === 0 && (
                  <p className="text-ink-faint">未检测到结构差异。</p>
                )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-end">
          <Button onClick={onCancel} variant="outline">
            取消
          </Button>
          <Button onClick={onCreateNew} variant="outline">
            另存为新版本
          </Button>
          <Button onClick={onOverwrite} variant="danger">
            覆盖同名{originLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
