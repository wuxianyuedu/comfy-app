"use client";

// 镜头生图阶段的工具栏（ISSUE #5330）：模型 / 尺寸 / 种子 / 批量 / 下一阶段。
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
  modelSelection: ModelSelection;
  onGenerateBatch: () => void;
  onModelSelectionChange: (next: ModelSelection) => void;
  onNextStage: () => void;
  onOpenModelAdapters: () => void;
  onSeedChange: (value: string) => void;
  onShotSizeChange: (value: ShotSizeState) => void;
  pendingCount: number;
  seedInput: string;
  shotSize: ShotSizeState;
};

export function ShotStudioToolbar({
  batchBusy,
  batchReady,
  modelSelection,
  onGenerateBatch,
  onModelSelectionChange,
  onNextStage,
  onOpenModelAdapters,
  onSeedChange,
  onShotSizeChange,
  pendingCount,
  seedInput,
  shotSize,
}: ShotStudioToolbarProps) {
  return (
    /* 模型选择（#4834 统一级联）：先选模式（文生图 / 图像编辑…）再选模型；
       本地 ComfyUI 工作流以「本地模型」组出现，生成时按候选分流两条通道。 */
    <div className="flex flex-wrap items-center gap-2">
      <ModelCascadeSelect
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
        <Icon data-icon="inline-start" name="settings" size={12} />
        模型适配
      </Button>
      {/* 不用 <label> 包住选择器：它内部会挂尺寸表配置弹窗，弹窗里的输入框
        会被 label 的点击行为抢焦点（弹窗开着、背后的下拉被一起触发）。 */}
      <div className="flex items-center gap-2 text-xs">
        <span className="text-muted-foreground">尺寸</span>
        <ShotSizePicker disabled={batchBusy} onChange={onShotSizeChange} value={shotSize} />
      </div>
      <SeedAdvancedField disabled={batchBusy} onChange={onSeedChange} value={seedInput} />
      <Button
        className="ml-auto h-auto rounded-lg px-3 py-1.5"
        disabled={batchBusy || pendingCount === 0 || !batchReady}
        onClick={onGenerateBatch}
        size="xs"
        variant="primary-solid"
      >
        {batchBusy ? "批量生成中…" : `批量生图 (${pendingCount})`}
      </Button>
      <Button
        className="text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
        onClick={onNextStage}
        size="xs"
        variant="secondary"
      >
        下一阶段 →
      </Button>
    </div>
  );
}
