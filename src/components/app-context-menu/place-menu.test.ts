/** 右键菜单落点计算（ISSUE #6612）—— happy-dom 不做布局，所以判据全落在纯函数上。 */
import { describe, expect, it } from "vitest";

import { CONTEXT_MENU_EDGE_PAD, placeContextMenu } from "./place-menu";

const VIEWPORT = { width: 1000, height: 800 };
const MENU = { width: 220, height: 260 };
const PAD = CONTEXT_MENU_EDGE_PAD;

function place(
  point: { x: number; y: number },
  overrides?: Partial<Parameters<typeof placeContextMenu>[0]>,
) {
  return placeContextMenu({ point, size: MENU, viewport: VIEWPORT, ...overrides });
}

describe("placeContextMenu", () => {
  it("中部：原样落在鼠标点上，不翻不动", () => {
    const p = place({ x: 300, y: 200 });
    expect(p).toEqual({ left: 300, top: 200, maxHeight: null, flippedUp: false });
  });

  it("底边：下方装不下就整体翻到点上方，且底边仍留边距", () => {
    const p = place({ x: 300, y: 700 });
    expect(p.flippedUp).toBe(true);
    expect(p.top).toBe(700 - MENU.height);
    expect(p.top + MENU.height + PAD).toBeLessThanOrEqual(VIEWPORT.height);
  });

  it("底边但翻上去会顶出顶部：夹到边距，不返回负坐标", () => {
    const p = place(
      { x: 300, y: 200 },
      { size: { width: 220, height: 260 }, viewport: { width: 1000, height: 300 } },
    );
    expect(p.top).toBe(PAD);
    expect(p.maxHeight).toBeNull();
  });

  it("右边缘：右侧装不下就整体左移，左边不出视口", () => {
    const p = place({ x: 900, y: 200 });
    expect(p.left).toBe(900 - MENU.width);
    expect(p.left).toBeGreaterThanOrEqual(PAD);
  });

  it("左上角：鼠标点贴着视口边时退到边距", () => {
    const p = place({ x: 0, y: 0 });
    expect(p.left).toBe(PAD);
    expect(p.top).toBe(PAD);
  });

  it("比视口还高：给出可滚上限，并把顶夹到边距", () => {
    const p = place({ x: 300, y: 200 }, { size: { width: 220, height: 900 } });
    expect(p.maxHeight).toBe(VIEWPORT.height - PAD * 2);
    expect(p.top).toBe(PAD);
  });

  it("视口比菜单还窄：left 退化到边距，不出现倒挂区间", () => {
    const p = place({ x: 10, y: 10 }, { viewport: { width: 100, height: 800 } });
    expect(p.left).toBe(PAD);
  });

  it("正好装下（边界相等）时不翻", () => {
    const p = place({ x: 300, y: VIEWPORT.height - MENU.height - PAD });
    expect(p.flippedUp).toBe(false);
    expect(p.top).toBe(VIEWPORT.height - MENU.height - PAD);
  });
});
