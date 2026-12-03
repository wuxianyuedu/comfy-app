"use client";

// ── 历史操作条（ISSUE #5750）：撤销 / 重做 / 还原默认确认 ──────────────
// 还原默认改为「先确认再执行」；确认后历史栈保留前一版，撤销按钮即
// 「撤销还原」的出口。历史只在本次会话内存里，清空不影响当前契约。

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { SectionLabel } from "~/components/ui/section-label";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

export function ContractHistoryControls({
  controller,
}: {
  controller: ModeContractEditorController;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const change = controller.lastChange;
  const summary = change
    ? `最近变更：新增 ${change.added.length} / 删除 ${change.removed.length} / 必填变化 ${change.requiredChanged.length}`
    : null;

  return (
    <div className="border-border bg-surface flex flex-col gap-2 rounded-xl border p-4">
      <SectionLabel>历史（本次会话）</SectionLabel>
      <div aria-label="历史操作" className="flex flex-wrap gap-2" role="group">
        <Button
          aria-label="撤销"
          disabled={!controller.canUndo}
          onClick={() => {
            controller.undo();
          }}
          size="sm"
          variant="outline"
        >
          撤销
        </Button>
        <Button
          aria-label="重做"
          disabled={!controller.canRedo}
          onClick={() => {
            controller.redo();
          }}
          size="sm"
          variant="outline"
        >
          重做
        </Button>
        {!confirmReset && (
          <Button
            aria-label="还原默认"
            disabled={controller.resetting}
            onClick={() => {
              setConfirmReset(true);
            }}
            size="sm"
            variant="outline"
          >
            还原默认
          </Button>
        )}
      </div>
      {confirmReset && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-warning-strong text-xs">
            把当前模式从本机覆盖移除？可用「撤销」找回。
          </span>
          <Button
            aria-label="确认还原默认"
            onClick={() => {
              setConfirmReset(false);
              void controller.resetToDefault();
            }}
            size="sm"
          >
            确认还原
          </Button>
          <Button
            aria-label="取消还原默认"
            onClick={() => {
              setConfirmReset(false);
            }}
            size="sm"
            variant="outline"
          >
            取消
          </Button>
        </div>
      )}
      {summary && (
        <p aria-live="polite" className="text-muted-foreground text-2xs" role="status">
          {summary}
        </p>
      )}
    </div>
  );
}
