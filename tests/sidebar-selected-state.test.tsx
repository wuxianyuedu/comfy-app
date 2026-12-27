/**
 * 侧栏选中态的**接线**判据（ISSUE #1291；形状在 #5454 改成「框」）：对比度在 `tests/sidebar-state-contrast.test.ts`，
 * 这里只管 `isActive` 是否真接到「选中档」。修复前 `isActive` 与 `hover` 共用
 * `data-active:bg-sidebar-accent`——prop 传得对，视觉却与「指针路过」无异，故必须由用例盯着。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { SidebarMenuButton, SidebarProvider } from "~/components/ui/sidebar";

/* jsdom 没有 matchMedia，`use-mobile` 会直接抛。桩只求「不窄」——本文件的判据
   与视口无关（形态同 `sidebar-auto-collapse.test.tsx`）。返回类型按平台 API
   写全（含旧式 addListener / removeListener 两个成员），赋值不需要断言收型。 */
beforeEach(() => {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  });
});

afterEach(cleanup);

/** 渲染一个导航项按钮，返回它的 DOM 节点。 */
function renderButton(isActive: boolean): HTMLElement {
  render(
    <SidebarProvider>
      <SidebarMenuButton isActive={isActive}>首页</SidebarMenuButton>
    </SidebarProvider>,
  );
  return screen.getByRole("button", { name: "首页" });
}

describe("侧栏导航项选中态接到选中档（ISSUE #1291）", () => {
  it("选中时用一圈品牌色框（data-active 那条内阴影），不再铺选中底色", () => {
    const btn = renderButton(true);
    /* #5454 起选中态的形状是「框」：`data-active:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]`
     * （规范 03 §3.6.6）。此前是 `data-active:bg-sidebar-selected` —— 中性表面的一档，
     * 与悬停档在结构上分不开（那正是 #1291 修过一次的形态）。 */
    expect(btn.className).toContain(
      "data-active:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]",
    );
    // 底色显式回到透明：选中行与相邻行同族，品牌语义只在框与指示条上。
    expect(btn.className).toContain("data-active:bg-transparent");
    // 反例：退回「选中 = 悬停同一档」时，两级状态在结构上就不可分辨。
    expect(btn.className).not.toContain("data-active:bg-sidebar-accent");
    expect(btn.className).not.toContain("data-active:bg-sidebar-selected");
  });

  it("选中态带品牌色指示条（不靠颜色深浅单打独斗）", () => {
    const btn = renderButton(true);
    // 形状/位置通道与色彩通道正交（规范 06 §6.3 / WCAG 1.4.1）——
    // 只靠底色深浅区分，色觉障碍用户看不出选中在哪一项。
    expect(btn.className).toContain("data-active:before:opacity-100");
    expect(btn.className).toContain("before:bg-primary-strong");
  });

  it("未选中时不落 data-active，但仍保留悬停档", () => {
    const btn = renderButton(false);
    // `active` state 由 isActive 经 useRender 落到 data-active（基元的既有通道）
    expect(btn.dataset["active"] !== undefined).toBe(false);
    expect(btn.className).toContain("hover:bg-sidebar-accent");
  });

  it("选中时落 data-active（与上一条互为反面）", () => {
    const btn = renderButton(true);
    expect(btn.dataset["active"] !== undefined).toBe(true);
  });
});
