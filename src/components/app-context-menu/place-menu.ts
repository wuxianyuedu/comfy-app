/**
 * 应用内右键菜单的落点计算（ISSUE #6612）。
 *
 * 菜单是手写的 `position: fixed`，没有 base-ui 那个 Positioner 替它算几何，
 * 所以「放不下怎么办」得自己定。三条规则，与 Chromium 默认菜单一致：
 *
 * 1. **放不下就翻**：鼠标点下方装不下整张菜单时，整体移到点**上方**；
 * 2. **翻过去还放不下就夹**：`left` / `top` 夹进视口，四周留一档边距；
 * 3. **比视口还高时能滚**：给出上限（视口减两档边距），交给容器自己滚 ——
 *    对应 ISSUE #4188 那条「按可用空间限高，不许写死整屏比例」的口径。
 *
 * 纯函数、无 DOM：几何由调用方量出来喂进来，判据落在单测里（happy-dom 不做布局，
 * 写进 UI 测试的几何断言等于没写）。
 */
import { clamp } from "~/lib/clamp";

/** 菜单与视口边缘之间留的边距（px）。Chromium 默认菜单在 4 附近。 */
export const CONTEXT_MENU_EDGE_PAD = 4;

export type MenuPoint = { x: number; y: number };
export type MenuSize = { height: number; width: number };
export type ViewportSize = { height: number; width: number };

export type MenuPlacement = {
  /** 是否因为下方装不下而翻到了点上方（读数用，便于用例断言）。 */
  flippedUp: boolean;
  left: number;
  /** 需要内部滚动时的上限；`null` = 整张菜单放得下。 */
  maxHeight: number | null;
  top: number;
};

/**
 * 把「点 + 菜单尺寸 + 视口」算成一个保证在视口内的落点。
 * 视口小到连一档边距都放不下时退化到边距本身（宁可溢出，也不返回负坐标）。
 */
export function placeContextMenu({
  pad = CONTEXT_MENU_EDGE_PAD,
  point,
  size,
  viewport,
}: {
  pad?: number;
  point: MenuPoint;
  size: MenuSize;
  viewport: ViewportSize;
}): MenuPlacement {
  const usableHeight = viewport.height - pad * 2;
  const maxHeight = size.height > usableHeight ? Math.max(0, usableHeight) : null;
  const placedHeight = maxHeight ?? size.height;

  // 垂直：先试「向下」，装不下就翻到点上方，最后夹进视口。
  const below = point.y;
  const fitsBelow = below + placedHeight + pad <= viewport.height;
  const preferredTop = fitsBelow ? below : point.y - placedHeight;
  const top = clamp(preferredTop, pad, viewport.height - placedHeight - pad);

  // 水平：右侧装不下就整体左移，再夹进视口。
  const fitsRight = point.x + size.width + pad <= viewport.width;
  const preferredLeft = fitsRight ? point.x : point.x - size.width;
  const left = clamp(preferredLeft, pad, viewport.width - size.width - pad);

  return { left, top, maxHeight, flippedUp: top < point.y };
}
