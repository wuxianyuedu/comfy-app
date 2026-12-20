"use client";

// 角色库选择模式的集合级动作（#5815）：「全选当前筛选 / 反选 / 清空」与
// 已选 / 当前结果计数。从 CharacterLibrary 拆出（§12.13 函数长度硬闸）。

import { Button } from "~/components/ui/button";

export const CharacterBulkBar = ({
  onClear,
  onInvert,
  onSelectAll,
  selectedCount,
  visibleCount,
}: {
  onClear: () => void;
  onInvert: () => void;
  onSelectAll: () => void;
  selectedCount: number;
  visibleCount: number;
}) => {
  return (
    <div aria-label="批量选择" className="mb-3 flex flex-wrap items-center gap-2" role="group">
      <span aria-live="polite" className="text-ink-faint text-2xs" role="status">
        已选 {selectedCount} / 当前 {visibleCount}
      </span>
      <Button onClick={onSelectAll} size="xs" type="button" variant="outline">
        全选当前
      </Button>
      <Button onClick={onInvert} size="xs" type="button" variant="outline">
        反选
      </Button>
      <Button
        disabled={selectedCount === 0}
        onClick={onClear}
        size="xs"
        type="button"
        variant="ghost"
      >
        清空
      </Button>
    </div>
  );
};
