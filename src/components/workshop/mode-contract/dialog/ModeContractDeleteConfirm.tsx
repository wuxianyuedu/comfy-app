"use client";

// ── 删除模式行内确认（从导航拆出，守住视图函数长度线）────────────────
// 确认后由 controller.deleteMode 落本机覆盖；开发检出还可再写回项目基线。

import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { Button } from "~/components/ui/button";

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
}) => (
  <div className="border-warning/40 bg-warning/10 flex flex-col gap-2 rounded-lg border p-2.5">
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
