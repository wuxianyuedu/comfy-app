// ── 虚拟列表行的容器内落点（队列 / 历史 / 项目产出共用）─────────────────────
//
// `@tanstack/virtual-core` 的 `VirtualItem.start` 是**相对滚动容器内容原点**的坐标，
// 首个可视行的起点是 `paddingStart + scrollMargin`；而行的绝对定位原点却是列表容器
// 自身（它已经位于滚动容器内 `offsetTop` 处）。直接把 `start` 写进 `translateY`
// 会把 scrollMargin 再叠加一次：列表顶部空出与 offsetTop 等高的一块，日期分组越多
// 后续分组错位越大（#5414）。
//
// 三处虚拟列表共用这一份换算，调用点不再各写一遍（§12.18）。

/**
 * 虚拟行相对列表容器的纵向偏移。
 *
 * @param start virtualizer 给出的整行起点（已含 scrollMargin）
 * @param scrollMargin 列表容器相对滚动容器内容原点的偏移
 */
export function virtualRowOffset(start: number, scrollMargin: number): number {
  return start - scrollMargin;
}
