"use client";

/** 历史列表的显示偏好小组件（#5415）：每行列数 + 悬停才显示错误与操作（实验）。
 *
 * 列数是「一排选一个」的单选，交给 `ui/select-chip`（aria-checked 驱动四层选中态）；
 * 悬停开关用 `ui/switch`。两者都只是视图偏好，状态由 `HistoryList` 持有 ——
 * 本组件不碰 localStorage，也不发请求（§17.2 第③层）。
 */

import { Label } from "~/components/ui/label";
import { SelectChip } from "~/components/ui/select-chip";
import { Switch } from "~/components/ui/switch";

import { HISTORY_COLUMN_OPTIONS, type HistoryColumnPreference } from "./history-types";

export function HistoryViewControls({
  columns,
  hoverReveal,
  onColumnsChange,
  onHoverRevealChange,
}: {
  columns: HistoryColumnPreference;
  /** 开启后错误条与底部动作排默认隐藏，悬停 / 聚焦到这张卡时才显示。 */
  hoverReveal: boolean;
  onColumnsChange: (next: HistoryColumnPreference) => void;
  onHoverRevealChange: (next: boolean) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* 「每行」：5 枚单选。固定档在窄屏由网格派生收敛，控件本身不拦。 */}
      <div
        aria-label="每行显示任务数"
        className="bg-subtle flex items-center gap-0.5 rounded-lg p-0.5"
        role="radiogroup"
      >
        <span aria-hidden className="text-ink-fainter text-2xs px-1.5">
          每行
        </span>
        {HISTORY_COLUMN_OPTIONS.map((option) => (
          <SelectChip
            aria-label={option.label}
            className="text-2xs h-auto min-w-7 justify-center rounded-md px-1.5 py-1 tabular-nums"
            key={String(option.value)}
            onClick={() => {
              onColumnsChange(option.value);
            }}
            selected={columns === option.value}
            shape="compact"
          >
            {option.short}
          </SelectChip>
        ))}
      </div>

      {/* 悬停显示（实验）：卡片高度不变 —— 占位保留，避免悬停时整行跳动。 */}
      <div className="border-border-subtle bg-subtle flex items-center gap-2 rounded-lg border px-2 py-1">
        <Switch
          aria-label="悬停时才显示错误与操作按钮（实验）"
          checked={hoverReveal}
          id="history-hover-reveal"
          onCheckedChange={(next) => {
            onHoverRevealChange(next);
          }}
          size="sm"
        />
        <Label className="text-ink-muted text-2xs" htmlFor="history-hover-reveal">
          悬停显示错误与按钮（实验）
        </Label>
      </div>
    </div>
  );
}
