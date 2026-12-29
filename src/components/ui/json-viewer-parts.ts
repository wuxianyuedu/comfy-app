"use client";

/** 把 active 状态从旧 mark 挪到新 mark —— 导航时只碰两个节点的属性。 */
export function setActiveMark(
  marks: Array<HTMLElement>,
  activeIndex: number,
  prevIndex: number,
): HTMLElement | null {
  if (prevIndex >= 0 && prevIndex < marks.length && prevIndex !== activeIndex) {
    delete marks[prevIndex]?.dataset["jvActiveHit"];
  }
  const active = marks[activeIndex] ?? null;
  if (active) {
    active.dataset["jvActiveHit"] = "true";
  }
  return active;
}

/** 删除掉之前注入的命中标记 — 重新扫描前先清干净 */
export function clearPreviousHighlights(body: HTMLElement) {
  // 1. 把注入的 <mark class="jv-hit-sub"> 还原成 textNode
  body.querySelectorAll("mark.jv-hit-sub").forEach((mark) => {
    const txt = document.createTextNode(mark.textContent || "");
    mark.parentNode?.replaceChild(txt, mark);
  });
  // 2. 合并相邻 textNode
  body.normalize();
}

// ─── 外层组件 ──────────────────────────────────────────────────────────────
export type JsonViewerProps = {
  data: unknown;
  /** 首屏折叠口径（阈值由下方 `collapseObjectsAfterLength` 决定）：
   *   - 0   → 全部展开（不折叠任何容器）
   *   - >=1 → 项数超过 `30 + N*40` 的 object/array 首屏折成 `…`，
   *           N 越大阈值越宽松（dense 场景下更紧凑）
   * 默认 1。 */
  initialCollapsedDepth?: number | undefined;
  /** Toolbar 副标题 (默认 "JSON") */
  title?: string | undefined;
};
