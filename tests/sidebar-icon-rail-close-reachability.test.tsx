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
 * ② **悬停组**：✕ 的浮现判据是行自身的 `group-hover/menu-item`，而 `SidebarRail`
 *    （轨右缘那条 16px 热区）是容器的最后一个孩子、不在任何 menu-item 里 ——
 *    指针一到那条带上，行失去悬停，✕ 就在指针下淡出。热区因此挂**列级**组
 *    `menu-column`（ISSUE #6392：借行级组名会让整列一起串色，见下面第 ④ 条）。
 * ③ **层级**：`SidebarRail` 是 `z-20`、`SidebarContent` 里的是 `z-base`，
 *    重叠的那 16px 里热区压住 ✕，点下去变成「切换侧栏」。
 *
 * ②③ 的判据留在 `ui/sidebar` 的类名上（真实浏览器里的几何/命中由 `pnpm screenshot`
 * 与人眼复核，本仓 DOM 档不擅长布局）；① 在本文件里真渲染一次，判属性落点。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { SidebarRowClose } from "~/components/studio/panels/SidebarRowClose.tsx";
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

/** 渲染「一行 + 它自己的 ✕」：`group` 决定挂哪个行级悬停组（普通行 / 项目分组行）。 */
function renderRowWithClose(group: "menu-item" | "row"): HTMLElement | null {
  render(
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarContent data-rail-overflow="visible">
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <span>行一</span>
                  <SidebarRowClose
                    group={group === "row" ? "row" : undefined}
                    label="行一"
                    onClose={() => undefined}
                  />
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarRail />
      </Sidebar>
    </SidebarProvider>,
  );
  return document.querySelector<HTMLElement>('[data-sidebar="menu-action"]');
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

  it("② 轨道热区在图标档接住**列级**悬停组（否则指针进热区、✕ 就淡出）", () => {
    const { rail } = renderRail();
    expect(rail?.className).toContain(
      "group-data-[collapsible=icon]:group-hover/menu-column:opacity-100",
    );
    /* 反向（ISSUE #6392）：热区不许借用行级组名 —— 那要求容器与行同名，
       于是「指针在列里」被读成「指针在这一行上」，整列行内反馈一起串色。 */
    expect(rail?.className).not.toContain("group-hover/menu-item");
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

  /**
   * ④ 悬停组名的归属（ISSUE #6392）：行级反馈（悬停背景 / 文字高亮）只认本行。
   * 现场读数（真浏览器，master `e2515609`）：悬停「首页」时 `:hover` 里只有首页，
   * 但 12 项计算背景同时变成 `rgb(42,42,45)`（`--sidebar-accent`）—— 因为容器与
   * 每行 li 曾挂**同名**的 `group/menu-item`，而 Tailwind 命名组变体是「任一同名
   * 祖先命中即成立」。列级让位需求（#6282）改走独立组名 `menu-column`。
   */
  it("④ 行级组名只属于每一行，容器不带（同名 ⇒ 整列一起亮）", () => {
    const { container } = renderRail();
    const li = document.querySelector('[data-slot="sidebar-menu-item"]');
    expect(li?.className).toContain("group/menu-item");
    expect(container?.className).not.toContain("group/menu-item");
    expect(container?.className).toContain("group/menu-column");
  });

  /**
   * ⑤ ✕ 的浮现**只认本行**（ISSUE #6753）。
   *
   * 现场：折叠轨上悬停 `工作流` 那一行，`工作流` 与 `工作流库` 两行的 ✕ 同时亮 ——
   * 因为 ✕ 上挂着列级组 `group-hover/menu-column`（#6282 为解决「指针从行移向 ✕ 时
   * 行级悬停断了」加的），它表达的是「指针在这一列里」，于是整列一起亮。
   * 撤掉之后靠「✕ 是本行 li 的后代 ⇒ 祖先悬停成立」+「✕ 自己的 `hover:` 兜底」两件事
   * 撑住 #6282 那一档，所以这里两个方向都要钉：本行组在、列级组不在。
   */
  it("⑤ ✕ 的浮现只认本行：行级组在、列级组不在（否则整列一起亮）", () => {
    for (const group of ["menu-item", "row"] as const) {
      const close = renderRowWithClose(group);
      expect(close, `group=${group} 没渲染出关闭钮`).not.toBeNull();
      expect(close?.className).toContain(`group-hover/${group}:opacity-100`);
      /* 兜底那一半：`opacity-0` 不影响命中测试（`pointer-events` 一直开着），
         所以指针落到 ✕ 自己身上也能把它留住 —— #6282 的「刚亮就被自己关掉」。 */
      expect(close?.className).toContain("hover:opacity-100");
      /* 反向：列级组就是 #6753 的现场，不许加回来。 */
      expect(close?.className).not.toContain("group-hover/menu-column");
      cleanup();
    }
  });
});
