/**
 * 图标轨（`collapsible=icon`）上「轨外关闭钮」的两条可达性判据（ISSUE #6282）。
 *
 * 用户现场：折叠轨上把指针移到行上，关闭钮（✕）不出现 ——「看不到关闭按钮」。
 * 实测三件事同时成立才让它点不到，这里各钉一条，任一条回退都会当场红：
 *
 * ① **裁切**：折叠轨的 ✕ 落在按钮右缘外 0~24px（`SidebarRowClose` 的
 *    `right-0 translate-x-full`），而 `SidebarContent` 图标档默认 `overflow-hidden`
 *    会把它整块裁掉（含命中测试）。所以要在轨外放东西的列必须显式声明
 *    `data-rail-overflow="visible"`。
 * ② **悬停组**：✕ 的浮现判据是 `group-hover/menu-item`，而 `SidebarRail`
 *    （轨右缘那条 16px 热区）是容器的最后一个孩子、不在任何 menu-item 里 ——
 *    指针一到那条带上，行失去悬停，✕ 就在指针下淡出。
 * ③ **层级**：`SidebarRail` 是 `z-20`、`SidebarContent` 里的是 `z-base`，
 *    重叠的那 16px 里热区压住 ✕，点下去变成「切换侧栏」。
 *
 * ②③ 的判据留在 `ui/sidebar` 的类名上（真实浏览器里的几何/命中由 `pnpm screenshot`
 * 与人眼复核，本仓 DOM 档不擅长布局）；① 在本文件里真渲染一次，判属性落点。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
} from "~/components/ui/sidebar";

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

function renderRail() {
  render(
    <SidebarProvider>
      {/* `Sidebar` 是容器的宿主（`sidebar-container` 那个 div 在它里面）——
         容器层级那条判据要从这一层取，缺了它整棵 header 都不渲染。 */}
      <Sidebar collapsible="icon">
        <SidebarContent data-rail-overflow="visible">
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>行</SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarRail />
      </Sidebar>
    </SidebarProvider>,
  );
  return {
    content: document.querySelector<HTMLElement>('[data-slot="sidebar-content"]'),
    rail: document.querySelector<HTMLElement>('[data-slot="sidebar-rail"]'),
    container: document.querySelector<HTMLElement>('[data-slot="sidebar-container"]'),
  };
}

describe("图标轨的轨外关闭钮可达（ISSUE #6282）", () => {
  it("① 声明了 data-rail-overflow=visible 的列在图标档不裁切（否则 ✕ 整块被裁掉）", () => {
    const { content } = renderRail();
    expect(content).not.toBeNull();
    expect(content?.dataset.railOverflow).toBe("visible");
    /* 判据必须挂在「属性 + 折叠档」这一对变体上：只写 overflow 会连展开态一起放开，
       只写折叠档则调用点声明了也没人读。 */
    expect(content?.className).toContain(
      "data-[rail-overflow=visible]:group-data-[collapsible=icon]:overflow-visible",
    );
    // 反向：默认那一档仍收着（不能让每一列都从轨里漏出长名称）。
    expect(content?.className).toContain("group-data-[collapsible=icon]:overflow-hidden");
  });

  it("② 轨道热区在图标档接住行级的悬停组（否则指针进热区、✕ 就淡出）", () => {
    const { rail } = renderRail();
    expect(rail?.className).toContain(
      "group-data-[collapsible=icon]:group-hover/menu-item:opacity-100",
    );
  });

  it("③ 轨道热区在图标档让到侧栏容器之下（否则热区压住 ✕ 的命中区）", () => {
    const { rail, container } = renderRail();
    expect(rail?.className).toContain("group-data-[collapsible=icon]:z-0");
    /* `z-0` 的参照是容器的 `z-10` —— 两者缺一份，让位就不成立。容器是
       `fixed` 定位（`sidebar-container` 那个 div），不是 `<Sidebar>` 最外层那个。 */
    expect(container?.className).toContain("fixed inset-y-0 z-10");
    /* 展开态不动：热区仍在最上层（图标档那两条都带 group-data 前缀）。 */
    expect(rail?.className).toContain("absolute inset-y-0 z-20");
  });
});
