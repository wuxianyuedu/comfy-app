// 工作流树吸顶头的纯计算：虚拟列表把每行放在独立绝对定位容器里，CSS `sticky`
// 会受该容器高度约束而失效，因此由滚动位置反查当前可视首行所属的一 / 二级分组，
// 交给列表顶部的独立浮层渲染。

import type { FlatRow } from "./WorkflowLibraryListParts";

export type TreeStickyAncestors = {
  /** 当前行所属的二级分组在 flatRows 里的下标。 */
  second?: number | undefined;
  /** 当前行所属的一级分组在 flatRows 里的下标。 */
  top?: number | undefined;
};

/** 为每个扁平行预计算它所属的一级 / 二级分组下标（不含行自身）。 */
export function buildTreeStickyAncestors(rows: ReadonlyArray<FlatRow>): Array<TreeStickyAncestors> {
  const branchIndexes: Array<number | undefined> = [];
  const ancestors: Array<TreeStickyAncestors> = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row === undefined) {
      continue;
    }
    const strictAncestors = branchIndexes.slice(0, row.depth);
    ancestors.push({ second: strictAncestors[1], top: strictAncestors[0] });
    if (row.kind === "branch") {
      branchIndexes[row.depth] = index;
      branchIndexes.length = row.depth + 1;
    }
  }
  return ancestors;
}

/** 二分查找第一个底边越过可视顶部的虚拟行（measurements 按 start 升序）。 */
export function firstVisibleFlatRowIndex(
  measurements: ReadonlyArray<{ end: number }>,
  visibleOffset: number,
): number {
  if (measurements.length === 0) {
    return -1;
  }
  if (visibleOffset <= 0) {
    return 0;
  }
  let low = 0;
  let high = measurements.length - 1;
  let answer = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const measurement = measurements[middle];
    if (measurement === undefined) {
      break;
    }
    if (measurement.end > visibleOffset) {
      answer = middle;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return answer;
}
