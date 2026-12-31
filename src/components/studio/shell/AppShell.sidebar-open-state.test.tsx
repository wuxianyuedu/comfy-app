/**
 * 侧栏打开项的页签态（ISSUE #3740）：某项的视图页签开着时，侧栏项要表达「这一页开着」
 * —— 图标落进品牌色浅底胶片，并在悬停 / 聚焦时浮现关闭按钮（点它走
 * `onCloseViewTab`，关的是那一页的页签）。首页是固定页签：永不出现打开态与关闭按钮。
 * 顶部页签栏已退役（ISSUE #4770）：瞬时页签改在侧栏「临时页签」组列出，常驻项不重复列。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AppShell } from "./AppShell";
import { ToastProvider } from "../panels/ToastProvider";
import type { WorkspaceView } from "../panels/NavItems";
import { tabKey, type ViewTab } from "../canvas/workspace-tabs";

/* CommandPalette 用 useRouter：测试环境没有 App Router 上下文，按既有用例的同一约定 mock。 */
vi.mock("next/navigation", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory13(),
);

/* jsdom 没有 `matchMedia`，`ui/sidebar` 挂载时就读它（与既有测试同一份桩）。 */
if (typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {
      void 0;
    },
    removeListener() {
      void 0;
    },
    addEventListener() {
      void 0;
    },
    removeEventListener() {
      void 0;
    },
    dispatchEvent() {
      return false;
    },
  });
}

afterEach(cleanup);

/** 造一组全局视图的打开页签（全局项无项目维度，projectId 恒 null）。 */
function tabsOf(...views: Array<WorkspaceView>): Array<ViewTab> {
  return views.map((view) => ({ key: tabKey(view, null), projectId: null, view }));
}

function renderShell(
  opts: {
    active?: WorkspaceView;
    defaultSidebarOpen?: boolean;
    generationPaused?: boolean;
    tabs?: Array<ViewTab>;
  } = {},
): {
  onCloseViewTab: ReturnType<typeof vi.fn>;
  onSelect: ReturnType<typeof vi.fn>;
} {
  const onCloseViewTab = vi.fn();
  const onSelect = vi.fn();
  render(
    /* 「项目」分组挂了 useToast（删除回执）：按应用真实层级包上 Provider。 */
    <ToastProvider>
      <AppShell
        active={opts.active ?? "home"}
        activeProjectId={null}
        {...(opts.defaultSidebarOpen === undefined
          ? {}
          : { defaultSidebarOpen: opts.defaultSidebarOpen })}
        {...(opts.generationPaused === undefined
          ? {}
          : { generationPaused: opts.generationPaused })}
        onCloseViewTab={onCloseViewTab}
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelect={onSelect}
        onShowAllProjects={vi.fn()}
        projects={[]}
        viewTabs={opts.tabs ?? []}
      >
        <div />
      </AppShell>
    </ToastProvider>,
  );
  return { onCloseViewTab, onSelect };
}

describe("侧栏「队列」行的暂停角标（ISSUE #5143）", () => {
  it("暂停时页签上直接显示「暂停」，不暂停时不显示", () => {
    renderShell({ active: "queue", generationPaused: true });
    const queue = screen.getByRole("button", { name: /队列/ });
    expect(queue.textContent).toContain("暂停");
    cleanup();

    renderShell({ active: "queue", generationPaused: false });
    expect(screen.getByRole("button", { name: "队列" }).textContent).not.toContain("暂停");
  });
});

describe("侧栏打开项的页签态（ISSUE #3740）", () => {
  it("开着页签的那几项，图标住进品牌色浅底胶片（打开态，不像通知角点）", () => {
    renderShell({ active: "home", tabs: tabsOf("home", "models", "console") });
    for (const label of ["模型", "控制台"]) {
      const chip = screen
        .getByRole("button", { name: label })
        .querySelector('[data-open-state="true"]');
      expect(chip, `${label} 应有打开态胶片`).not.toBeNull();
      expect(chip?.className).toContain("bg-primary-soft");
      expect(chip?.className).toContain("text-primary-strong");
    }
  });

  it("没开页签的项没有胶片，也没有关闭按钮", () => {
    renderShell({ active: "home", tabs: tabsOf("home", "models") });
    expect(
      screen.getByRole("button", { name: "历史" }).querySelector('[data-open-state="true"]'),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "关闭 历史 页签" })).toBeNull();
  });

  it("开着的那项有关闭按钮，点它把那一页的页签 key 交给 onCloseViewTab", () => {
    const { onCloseViewTab } = renderShell({
      active: "home",
      tabs: tabsOf("home", "models", "console"),
    });
    /* 关闭走 pointerDown（ISSUE #3789）：行级 tooltip 收起引发的重渲染会让
       真实点击的 click 事件落到行 <li> 上；pointerdown 阶段目标稳定。 */
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭 控制台 页签" }));
    expect(onCloseViewTab).toHaveBeenCalledTimes(1);
    expect(onCloseViewTab).toHaveBeenCalledWith(tabKey("console", null));
  });

  it("点关闭按钮不会顺带触发 onSelect（关闭是兄弟控件，不进导航）", () => {
    const { onSelect } = renderShell({ active: "home", tabs: tabsOf("home", "models") });
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭 模型 页签" }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("首页是固定页签：即使它在打开列表里，也没有打开态与关闭按钮", () => {
    renderShell({ active: "home", tabs: tabsOf("home", "models") });
    expect(
      screen.getByRole("button", { name: "首页" }).querySelector('[data-open-state="true"]'),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "关闭 首页 页签" })).toBeNull();
  });

  it("侧栏常驻项不进「临时页签」组；设置这类瞬时页签列在那里（ISSUE #4770）", () => {
    renderShell({
      active: "home",
      tabs: tabsOf("home", "models", "console", "settings"),
    });
    /* 「临时页签」组 = 带「临时页签」组标签的那个 sidebar-group。 */
    const tempGroup = screen
      .getAllByText("临时页签")
      .map((node) => node.closest('[data-slot="sidebar-group"]'))
      .find((group): group is HTMLElement => group instanceof HTMLElement);
    expect(tempGroup).toBeDefined();
    const names = [...tempGroup!.querySelectorAll("button")].map((btn) => btn.textContent);
    /* 常驻项（首页 / 模型 / 控制台）不重复列；不在侧栏的瞬时页签（设置）列在这里。 */
    expect(names.join("|")).not.toContain("首页");
    expect(names.join("|")).not.toContain("控制台");
    expect(names.some((name) => name.includes("设置"))).toBe(true);
  });

  it("没传 viewTabs（旧调用方）时整格静默：无角点、无关闭按钮，导航照旧", () => {
    const { onSelect } = renderShell({ active: "home" });
    expect(screen.queryByRole("button", { name: "关闭 模型 页签" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "模型" }));
    expect(onSelect).toHaveBeenCalledWith("models");
  });
});

/* ── 折叠态（图标轨）的关闭按钮（ISSUE #4981，#5040 改定位）──────────────
 * 此前关闭按钮挂 `group-data-[collapsible=icon]:hidden`，折叠后想关页签必须先
 * 展开侧栏。#4981 让它在折叠态也浮现（最初压在图标右上角盖住图标），#5040 移到
 * 图标右侧、垂直居中（top-1/2 / right-[-6px] / size-3），交互链路不变。 */
describe("折叠态侧栏的关闭按钮（ISSUE #4981）", () => {
  /** 折叠前提先验：侧栏真处于 `data-collapsible=icon`，后面的类断言才有意义。 */
  function expectCollapsedContext() {
    const collapsed = document.querySelector('[data-collapsible="icon"]');
    expect(collapsed, "侧栏应处于折叠（图标轨）态").not.toBeNull();
  }

  it("折叠态下开着页签的项，关闭按钮不再被藏，移到图标右侧（不盖图标）", () => {
    renderShell({
      active: "home",
      tabs: tabsOf("home", "models"),
      defaultSidebarOpen: false,
    });
    expectCollapsedContext();
    const close = screen.getByRole("button", { name: "关闭 模型 页签" });
    expect(close.className).not.toContain("group-data-[collapsible=icon]:hidden");
    /* #5040：不再是右上角盖图标的 top-0.5/right-0.5，改为垂直居中靠右缘外移。 */
    expect(close.className).not.toContain("group-data-[collapsible=icon]:top-0.5");
    expect(close.className).toContain("group-data-[collapsible=icon]:top-1/2");
    /* #5059：贴住悬浮**只向右**拉宽的胶片右缘；#5566 之后不写死负偏移 —— 关闭钮
     * 用 `right-0` + `translate-x-full` 走出按钮右缘，底拉宽到哪儿它跟到哪儿。 */
    expect(close.className).toContain("group-data-[collapsible=icon]:right-0");
    expect(close.className).toContain("group-data-[collapsible=icon]:translate-x-full");
    /* 触控目标 ≥24px：折叠态不再把命中区压到 `size-3`；12px 视觉图标由内层 `<X size={12}>` 保留。 */
    expect(close.className).toContain("size-6");
    expect(close.className).not.toContain("group-data-[collapsible=icon]:size-3");
    /* #5059：关闭钮比底片拉宽晚 100ms 淡入，节奏是「底片先展开、按钮再落位」。 */
    expect(close.className).toContain("group-data-[collapsible=icon]:delay-100");
  });

  it("折叠态打开态胶片绝对定位居中，尺寸与展开态一致（#5649 / #6390）", () => {
    renderShell({
      active: "history",
      tabs: tabsOf("history", "models"),
      defaultSidebarOpen: false,
    });
    expectCollapsedContext();
    const glyph = document.querySelector('[data-open-state="true"]');
    expect(glyph, "打开态项应有胶片").not.toBeNull();
    /* 折叠态胶片 absolute 居中；尺寸两档都取 size-6（24px）—— 收起后图标背景
     * **不比展开档大**（#5649：折叠档曾是 size-8，铺满 32px 的按钮，收起反而
     * 变大；#6390 又从 28px 收到 24px，让 32px 的按钮里留出 4px 边距，
     * 背景不再「框不住」16px 的图标）。 */
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:absolute");
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:size-6");
    expect(glyph!.className).not.toContain("group-data-[collapsible=icon]:size-7");
    expect(glyph!.className).not.toContain("group-data-[collapsible=icon]:size-8");
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:left-1/2");
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:top-1/2");
    /* #5059 反馈：悬浮 / 聚焦时底片**只向右**拉宽，左缘保持 0 与轨对齐，
     * 不往左扩盖住按钮左侧那条「当前打开页签」指示条（data-active:before）。 */
    expect(glyph!.className).not.toContain(
      "group-hover/menu-item:group-data-[collapsible=icon]:-left-2",
    );
    expect(glyph!.className).not.toContain(
      "group-focus-within/menu-item:group-data-[collapsible=icon]:-left-2",
    );
    /* #6390：拉宽这一档**收进按钮**，一像素都不越出 32px 的按钮 —— 100% 是滚到左缘外
     * 那 8px 之后的宽度（32px），再 +8 / +4 都会顶出按钮：实测 +4px 得 36px、右缘 42px，
     * 按钮右缘 40px，越 2px。改成 100%-5px：静止 24px → 悬停 27px，左 11 / 右 38，在框内。
     * 容器更窄时（按钮 31px）按比例缩，同样不越框。 */
    expect(glyph!.className).toContain(
      "group-hover/menu-item:group-data-[collapsible=icon]:w-[calc(100%-5px)]",
    );
    expect(glyph!.className).toContain(
      "group-focus-within/menu-item:group-data-[collapsible=icon]:w-[calc(100%-5px)]",
    );
    expect(glyph!.className).not.toContain("w-[calc(100%+8px)]");
    expect(glyph!.className).not.toContain("w-[calc(100%+4px)]");
  });

  it("折叠态底片只向右拉宽、左缘不动，关闭钮贴底片右侧不挡图标（#5059 反馈）", () => {
    renderShell({
      active: "history",
      tabs: tabsOf("history", "models"),
      defaultSidebarOpen: false,
    });
    expectCollapsedContext();
    const glyph = document.querySelector('[data-open-state="true"]');
    expect(glyph, "打开态项应有胶片").not.toBeNull();
    /* 左缘钉住（居中那枚方形）：不往左扩，才不会盖住当前页签指示条（left-0 的伪元素）。 */
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:left-1/2");
    expect(glyph!.className).not.toContain(
      "group-hover/menu-item:group-data-[collapsible=icon]:-left-2",
    );
    expect(glyph!.className).not.toContain(
      "group-focus-within/menu-item:group-data-[collapsible=icon]:-left-2",
    );
    /* 只改宽度（#5566 起连框一起动，多一档 box-shadow）：动画面也不含 left，
     * 免得哪天又偷偷加回左移。 */
    expect(glyph!.className).toContain("transition-[width,box-shadow]");
    /* 图标随底一起居中（translate 居中 + flex 居中）：拉宽只改宽度，图标位置不动，
     * 不会被带着右移去撞关闭钮。 */
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:-translate-x-1/2");
    expect(glyph!.className).toContain("items-center");
    expect(glyph!.className).not.toContain("group-data-[collapsible=icon]:pl-2");
    const close = screen.getByRole("button", { name: "关闭 模型 页签" });
    /* 关闭钮贴在拉宽底片右缘之外（#5566：`right-0` + `translate-x-full`），
     * 不再压在 32px 方形里跟图标抢位置。 */
    expect(close.className).toContain("group-data-[collapsible=icon]:translate-x-full");
    expect(close.className).not.toContain("group-data-[collapsible=icon]:right-[-8px]");
  });

  it("折叠态打开项放开按钮 overflow 并隐藏名称，拉宽胶片不被裁、文字不漏出轨外（#5059）", () => {
    renderShell({
      active: "models",
      tabs: tabsOf("models"),
      defaultSidebarOpen: false,
    });
    expectCollapsedContext();
    const button = screen.getByRole("button", { name: "模型" });
    expect(button.className).toContain("group-data-[collapsible=icon]:overflow-visible");
    const label = [...button.querySelectorAll("span")].find(
      (el) => el.textContent.trim() === "模型",
    );
    expect(label, "名称 span 应存在").toBeDefined();
    /* 视觉上藏掉，但必须保留可访问名 —— 折叠态仍要能被读屏器/E2E 按名称定位。 */
    expect(label!.className).toContain("group-data-[collapsible=icon]:sr-only");
  });

  it("折叠态选中框画在打开态底上：底不铺满按钮，框与底同宽（#5566）", () => {
    renderShell({
      active: "models",
      tabs: tabsOf("models"),
      defaultSidebarOpen: false,
    });
    expectCollapsedContext();
    const glyph = document.querySelector<HTMLElement>('[data-open-state="true"]');
    expect(glyph, "打开态项应有胶片").not.toBeNull();
    /* 这一档的底不再 `inset-0` 铺满按钮（32px），而是与展开态对齐的方形 ——
     * 铺满时底会比框大一圈、悬停向右长 8px 还会把框整个盖掉（#5566 的现场）。
     * 折叠档与展开档同取 size-6（#5649 / #6390：收起后图标背景不比展开时大，
     * 且要在 32px 的按钮里留出边距）。 */
    expect(glyph!.className).not.toContain("group-data-[collapsible=icon]:inset-0");
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:size-6");
    expect(glyph!.className).not.toContain("group-data-[collapsible=icon]:size-7");
    expect(glyph!.className).not.toContain("group-data-[collapsible=icon]:size-8");
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:left-1/2");
    expect(glyph!.className).toContain("group-data-[collapsible=icon]:top-1/2");
    /* 选中框挂在这块底上，且带 `data-active` 属性判据 —— 后者必须写在底自己身上：
     * `SidebarMenuButton` 的 `isActive` 只落成按钮的 `data-active`，不往子元素转发。 */
    expect(glyph!.className).toContain(
      "group-data-[collapsible=icon]:data-[active]:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]",
    );
    expect(glyph!.dataset["active"]).toBe("");
  });

  it("折叠态未选中项不挂 data-active，也就不画框（#5566 的负控）", () => {
    renderShell({
      active: "home",
      tabs: tabsOf("home", "models"),
      defaultSidebarOpen: false,
    });
    expectCollapsedContext();
    const glyph = screen
      .getByRole("button", { name: "模型" })
      .querySelector<HTMLElement>('[data-open-state="true"]');
    expect(glyph, "打开态项应有胶片").not.toBeNull();
    expect(glyph!.dataset["active"]).toBeUndefined();
  });

  it("折叠态点关闭按钮仍走 pointerdown → onCloseViewTab（链路不回退）", () => {
    const { onCloseViewTab } = renderShell({
      active: "home",
      tabs: tabsOf("home", "console"),
      defaultSidebarOpen: false,
    });
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭 控制台 页签" }));
    expect(onCloseViewTab).toHaveBeenCalledWith(tabKey("console", null));
  });

  it("折叠态打开项的选中框只画在胶片上：外层框与左竖线在该档淡出（#6282）", () => {
    renderShell({
      active: "models",
      tabs: tabsOf("models"),
      defaultSidebarOpen: false,
    });
    expectCollapsedContext();
    /* #5649 的 z-10 抬竖线在 32px 里叠出「外框 + 内框 + 竖线 + 焦点环」四层紫；
     * #6282 改为一个状态一条线索：框只留在会居中/悬停右扩的胶片上。 */
    const button = screen.getByRole("button", { name: "模型" });
    expect(button.className).toContain("group-data-[collapsible=icon]:data-[active]:shadow-none");
    expect(button.className).toContain("group-data-[collapsible=icon]:before:opacity-0");
    expect(button.className).not.toContain("before:z-10");
    /* 基类仍保留展开态的框与左竖线；被折叠档的覆盖类压制，不是删掉。 */
    expect(button.className).toContain(
      "data-active:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]",
    );
    expect(button.className).toContain("before:left-0");
    const glyph = button.querySelector<HTMLElement>('[data-open-state="true"]');
    expect(glyph?.className).toContain(
      "group-data-[collapsible=icon]:data-[active]:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]",
    );
    expect(glyph?.dataset["active"]).toBe("");
  });

  it("折叠态选中但未打开页签的项仍保留外层框与左竖线，线索不丢（#6282）", () => {
    /* 没有打开态胶片可挂框，不能把它也一起撤掉。 */
    renderShell({ active: "home", tabs: [], defaultSidebarOpen: false });
    expectCollapsedContext();
    const button = screen.getByRole("button", { name: "首页" });
    expect(button.dataset["active"]).toBe("");
    expect(button.className).not.toContain(
      "group-data-[collapsible=icon]:data-[active]:shadow-none",
    );
    expect(button.className).toContain("data-active:before:opacity-100");
    expect(button.className).toContain("before:left-0");
    expect(button.querySelector('[data-open-state="true"]')).toBeNull();
  });

  it("展开态回归：关闭按钮仍是行右缘形态（right-2），无折叠隐藏类", () => {
    renderShell({ active: "home", tabs: tabsOf("home", "models"), defaultSidebarOpen: true });
    const close = screen.getByRole("button", { name: "关闭 模型 页签" });
    expect(close.className).toContain("right-2");
    expect(close.className).not.toContain("group-data-[collapsible=icon]:hidden");
  });
});
