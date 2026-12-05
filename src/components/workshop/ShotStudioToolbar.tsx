"use client";

// 镜头生图阶段的工具栏（ISSUE #5330 / 重排 #5398）：配置 → 参数 → 唯一主操作三层。
// 从 ShotStudio 拆出，避免主组件函数越过 400 行硬闸；纯展示 + 回调上抛。

import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";

import { ModelCascadeSelect, type ModelSelection } from "./ModelCascadeSelect";
import { SeedAdvancedField } from "./SeedAdvancedField";
import { ShotSizePicker } from "./ShotSizePicker";
import type { ShotSizeState } from "./shot-size-config";

export type ShotStudioToolbarProps = {
  batchBusy: boolean;
  /** 是否已选中可用模型（生成按钮的放行判据）。 */
  batchReady: boolean;
  /** 全表在跑的镜头数。 */
  busyCount: number;
  /** 已出图的镜头数（与总数一起显示进度）。 */
  doneCount: number;
  /** 失败镜头数（0 时不渲染）。 */
  failedCount: number;
  modelSelection: ModelSelection;
  onGenerateBatch: () => void;
  /** 跳到第一张失败镜头（失败计数芯片的出口，#5952）。 */
  onJumpToFailure: () => void;
  onModelSelectionChange: (next: ModelSelection) => void;
  onOpenModelAdapters: () => void;
  onSeedChange: (value: string) => void;
  onShotSizeChange: (value: ShotSizeState) => void;
  pendingCount: number;
  seedInput: string;
  shotSize: ShotSizeState;
  /** 镜头总数（统计「已成图 x/y」）。 */
  totalCount: number;
};

/** 阶段工具栏：配置（模式 / 模型）与参数一排，主操作与当前进度同区。
 *  纯展示 + 回调上抛，不取数。 */
export function ShotStudioToolbar({
  batchBusy,
  batchReady,
  busyCount,
  doneCount,
  failedCount,
  modelSelection,
  onGenerateBatch,
  onJumpToFailure,
  onModelSelectionChange,
  onOpenModelAdapters,
  onSeedChange,
  onShotSizeChange,
  pendingCount,
  seedInput,
  shotSize,
  totalCount,
}: ShotStudioToolbarProps) {
  return (
    <section
      aria-label="生图工具栏"
      className="border-border bg-surface rounded-2xl border p-4"
      data-component="workshop-shot-toolbar"
    >
      {/* 第一层·配置 + 主操作：模型决定走哪条生成通道；批量出图是这一段唯一的主按钮，
          与「还剩几镜要生成」放在同一行。 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          {/* items-start + w-auto：级联选择器根容器默认 stretch 会把下拉拉满整行，
              这里按内容宽度收成紧凑胶囊（ISSUE #5403）。 */}
          <ModelCascadeSelect
            className="w-auto items-start"
            emptyHint="short"
            kind="image"
            onSelectionChange={onModelSelectionChange}
            selection={modelSelection}
          />
          <Button
            className="text-muted-foreground hover:text-ink bg-subtle hover:bg-surface-2 h-auto gap-1 rounded-lg px-3 py-1.5"
            onClick={onOpenModelAdapters}
            size="xs"
            variant="ghost"
          >
            <Icon data-icon="inline-start" name="settings" size={16} />
            模型适配
          </Button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="text-muted-foreground bg-subtle text-2xs rounded-full px-2.5 py-1 tabular-nums">
            已成图 {doneCount}/{totalCount}
          </span>
          {busyCount > 0 && (
            <span className="bg-info/15 text-info-strong text-2xs rounded-full px-2.5 py-1 tabular-nums">
              生成中 {busyCount}
            </span>
          )}
          {failedCount > 0 && (
            <Button
              aria-label={`跳到失败镜头（${failedCount}）`}
              className="bg-destructive/10 text-destructive hover:bg-destructive/20 text-2xs rounded-full px-2.5 tabular-nums"
              onClick={onJumpToFailure}
              size="xs"
              variant="ghost"
            >
              失败 {failedCount}
            </Button>
          )}
          <Button
            className="h-auto rounded-lg px-4 py-2"
            disabled={batchBusy || pendingCount === 0 || !batchReady}
            onClick={onGenerateBatch}
            size="sm"
            variant="primary-solid"
          >
            {batchBusy
              ? "批量生成中…"
              : pendingCount === 0 && totalCount > 0 && doneCount === totalCount
                ? "本批已全部出图"
                : `批量生图 (${pendingCount})`}
          </Button>
        </div>
      </div>

      {/* 第二层·参数：尺寸与高级种子。高级默认收起，只有需要微调时才展开。 */}
      <div className="border-border-subtle mt-3 flex flex-wrap items-center gap-3 border-t pt-3">
        {/* 不用 <label> 包住选择器：它内部会挂尺寸表配置弹窗，弹窗里的输入框
            会被 label 的点击行为抢焦点（弹窗开着、背后的下拉被一起触发）。 */}
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground shrink-0 whitespace-nowrap">尺寸</span>
          <ShotSizePicker disabled={batchBusy} onChange={onShotSizeChange} value={shotSize} />
        </div>
        <SeedAdvancedField disabled={batchBusy} onChange={onSeedChange} value={seedInput} />
        <p className="text-muted-foreground text-2xs ml-auto">
          批量只补未出图镜头；先单镜试参数，确认后回上方批量。
        </p>
      </div>
    </section>
  );
}
