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
  modelSelection: ModelSelection;
  onGenerateBatch: () => void;
  onModelSelectionChange: (next: ModelSelection) => void;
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
  onOpenModelAdapters,
  onSeedChange,
  onShotSizeChange,
  pendingCount,
  seedInput,
  shotSize,
}: ShotStudioToolbarProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* 第一层·配置：模式与模型决定走哪条生成通道（本地 ComfyUI / API 直连）。 */}
      <div className="flex flex-wrap items-start gap-2">
        {/* items-start + w-auto：级联选择器根容器默认 stretch 会把下拉拉满整行，
            这里按内容宽度收成紧凑胶囊（ISSUE #5403）。 */}
        <ModelCascadeSelect
          className="w-auto items-start"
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
      </div>

      {/* 第二层·参数：尺寸与高级种子。高级默认收起，只有需要微调时才展开。 */}
      <div className="border-border-subtle flex flex-wrap items-start gap-3 border-t pt-3">
        {/* 不用 <label> 包住选择器：它内部会挂尺寸表配置弹窗，弹窗里的输入框
            会被 label 的点击行为抢焦点（弹窗开着、背后的下拉被一起触发）。 */}
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground shrink-0 whitespace-nowrap">尺寸</span>
          <ShotSizePicker disabled={batchBusy} onChange={onShotSizeChange} value={shotSize} />
        </div>
        <SeedAdvancedField disabled={batchBusy} onChange={onSeedChange} value={seedInput} />
      </div>

      {/* 第三层·主操作：整块区域只有这一颗实心按钮，放在镜头列表之前。 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-2xs">
          选好模式与模型后，为所有待生成镜头批量出图。
        </p>
        <Button
          className="h-auto rounded-lg px-4 py-2"
          disabled={batchBusy || pendingCount === 0 || !batchReady}
          onClick={onGenerateBatch}
          size="sm"
          variant="primary-solid"
        >
          {batchBusy ? "批量生成中…" : `批量生图 (${pendingCount})`}
        </Button>
      </div>
    </div>
  );
}
