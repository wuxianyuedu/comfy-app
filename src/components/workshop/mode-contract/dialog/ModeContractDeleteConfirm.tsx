"use client";

// ── 删除模式行内确认（从导航拆出，守住视图函数长度线）────────────────
// 确认块贴在触发删除的那一行正下方（操作者在哪点就在哪看到），确认后由
// controller.deleteMode 落本机覆盖；开发检出还可再写回项目基线。
// Esc / 点击确认块外部取消；挂载时把焦点交给「确认删除」并保证在可视范围内。

import { useEffect, useRef } from "react";

import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { Button } from "~/components/ui/button";
import { useHotkey } from "~/components/ui/use-hotkey";

import { contractModeLabel } from "../mode-contract-config";

export const ModeContractDeleteConfirm = ({
  busy,
  contracts,
  error,
  mode,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  contracts?: ReadonlyArray<ModeContract> | undefined;
  error: string | null;
  mode: string;
  onCancel: () => void;
  onConfirm: (mode: string) => void;
}) => {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) {
      return;
    }
    root.querySelector<HTMLButtonElement>('button[aria-label="确认删除模式"]')?.focus();
    root.scrollIntoView({ block: "nearest" });
  }, []);

  useHotkey({ key: "Escape" }, onCancel, { filterInput: false });

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) {
        onCancel();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onCancel]);

  return (
    <div
      className="border-warning/40 bg-warning/10 flex flex-col gap-2 rounded-lg border p-2.5"
      data-slot="mode-contract-delete-confirm"
      ref={rootRef}
    >
      <p className="text-warning-strong text-xs">
        删除模式「{contractModeLabel(mode, contracts)}」（{mode}
        ）？生效清单会移除它，开发检出可用「保存到项目仓库」一并写回项目基线。
      </p>
      {error !== null && (
        <p aria-live="assertive" className="text-danger-strong text-xs" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          aria-label="确认删除模式"
          disabled={busy}
          onClick={() => {
            onConfirm(mode);
          }}
          size="sm"
        >
          {busy ? "删除中…" : "确认删除"}
        </Button>
        <Button aria-label="取消删除模式" onClick={onCancel} size="sm" variant="outline">
          取消
        </Button>
      </div>
    </div>
  );
};
