"use client";

/** 历史列表的显示偏好小组件（#5415）：每行列数（滑动条）+ 悬停才显示错误与操作（实验）。
 *
 * 列数用 `ui/range-slider`（项目内单值滑块唯一入口，规范 16 §16.2.3）在 1..4 之间滑，
 * 档位用小圆点标出；「自动」是一枚独立 chip（按窗口宽度）。悬停开关用 `ui/switch`。
 * 两者都只是视图偏好，状态由 `HistoryList` 持有 —— 本组件不碰 localStorage，也不发请求
 *（§17.2 第③层）。
 */

import { Label } from "~/components/ui/label";
import { RangeSlider } from "~/components/ui/range-slider";
import { SelectChip } from "~/components/ui/select-chip";
import { Switch } from "~/components/ui/switch";

import {
  HISTORY_COLUMN_MAX,
  HISTORY_COLUMN_MIN,
  type HistoryColumnPreference,
} from "./history-types";

/** 滑动条上的档位点（1..4 各一枚）；当前值那一枚被滑块盖住，不重复画。 */
const COLUMN_STEPS = Array.from(
  { length: HISTORY_COLUMN_MAX - HISTORY_COLUMN_MIN + 1 },
  (_unused, index) => HISTORY_COLUMN_MIN + index,
);

/** 「自动」档把滑块停在的位置：宽屏默认两列（与 `resolveHistoryGridColumns` 的 auto 口径一致）。 */
const AUTO_SLIDER_POSITION = 2;

/** 滑块给的是 number，收窄成列数联合（1..4）再交给上层，避免 `as` 断言。 */
function isColumnCount(value: number): value is 1 | 2 | 3 | 4 {
  return Number.isInteger(value) && value >= HISTORY_COLUMN_MIN && value <= HISTORY_COLUMN_MAX;
}

export const HistoryViewControls = ({
  columns,
  hoverReveal,
  onColumnsChange,
  onHoverRevealChange,
}: {
  columns: HistoryColumnPreference;
  /** 开启后错误条与底部动作排默认收起，悬停 / 聚焦到这张卡时才展开。 */
  hoverReveal: boolean;
  onColumnsChange: (next: HistoryColumnPreference) => void;
  onHoverRevealChange: (next: boolean) => void;
}) => {
  const isAuto = columns === "auto";
  const sliderValue = isAuto ? AUTO_SLIDER_POSITION : columns;
  const span = HISTORY_COLUMN_MAX - HISTORY_COLUMN_MIN;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* 「每行」：自动 chip + 1..4 滑动条（档位点标出四档）。 */}
      <div className="bg-subtle flex items-center gap-2 rounded-lg px-2 py-1">
        <span aria-hidden className="text-ink-fainter text-2xs">
          每行
        </span>
        {/* 滑块的可访问名：base-ui 只把 Root 的 aria-labelledby 下发给 thumb，aria-label 不下发。 */}
        <span className="sr-only" id="history-columns-label">
          每行显示任务数
        </span>
        <SelectChip
          aria-label="自动（按窗口宽度）"
          className="text-2xs h-auto rounded-md px-1.5 py-1"
          onClick={() => {
            onColumnsChange("auto");
          }}
          selected={isAuto}
          shape="compact"
        >
          自动
        </SelectChip>
        <div className="relative flex w-24 items-center">
          <RangeSlider
            aria-labelledby="history-columns-label"
            className="w-full"
            max={HISTORY_COLUMN_MAX}
            min={HISTORY_COLUMN_MIN}
            onChange={(next) => {
              if (isColumnCount(next)) {
                onColumnsChange(next);
              }
            }}
            step={1}
            value={sliderValue}
          />
          {/* 档位点：只画没被滑块盖住的（当前值由白色滑块本身表达）。 */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2">
            {COLUMN_STEPS.filter((step) => step !== sliderValue).map((step) => (
              <span
                className="bg-ink-bright/70 absolute size-1 -translate-x-1/2 -translate-y-1/2 rounded-full"
                key={step}
                style={{ left: `${((step - HISTORY_COLUMN_MIN) / span) * 100}%` }}
              />
            ))}
          </div>
        </div>
        <span className="text-ink-muted text-2xs w-9 text-center tabular-nums">
          {isAuto ? "自动" : `${sliderValue} 列`}
        </span>
      </div>

      {/* 悬停显示（实验）：非悬停时收起错误条与动作排，悬停 / 聚焦 / 点按才展开。 */}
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
          悬停显示错误与按钮（实验，触屏点“显示操作”）
        </Label>
      </div>
    </div>
  );
};
