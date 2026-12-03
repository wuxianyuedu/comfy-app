"use client";

// 角色多选：普通点击切换单卡，Shift 点击按当前结果顺序加选一段（#5815）。
// 锚点放在 ref 里，移动它不触发重渲染。
import { useRef } from "react";

export function useCharacterRangeSelect(args: {
  addSelection: (ids: ReadonlyArray<string>) => void;
  itemIds: ReadonlyArray<string>;
  toggleSelection: (id: string) => void;
}): (id: string, shiftKey?: boolean) => void {
  const anchorRef = useRef<string | null>(null);
  return (id: string, shiftKey = false) => {
    const { addSelection, itemIds, toggleSelection } = args;
    const anchor = anchorRef.current;
    if (shiftKey && anchor !== null) {
      const from = itemIds.indexOf(anchor);
      const to = itemIds.indexOf(id);
      if (from !== -1 && to !== -1) {
        const [start, end] = from <= to ? [from, to] : [to, from];
        addSelection(itemIds.slice(start, end + 1));
        anchorRef.current = id;
        return;
      }
    }
    toggleSelection(id);
    anchorRef.current = id;
  };
}
