/* 顶部工具条的可见行为：侧栏开合按钮 + 当前视图标题 + 全局搜索入口。
 *
 * 标题这块是**从侧栏头部搬过来的**（ISSUE #1283：侧栏那条「Comfy-APP」名称行不
 * 承载信息，却白占一整条纵向空间）。所以这里既钉「标题在工具条上」，也钉「应用名
 * 已经不在侧栏头部了」—— 只钉前者的话，旧的名称行再多留一版也没人发现。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SidebarProvider } from "~/components/ui/sidebar";

import { AppShell } from "../shell/AppShell";
import { ToastProvider } from "./ToastProvider";
import { TopBar } from "./TopBar";
import { useLaunchTimingsEntryStore } from "../logs/launch-timings-entry-store";

/* jsdom 没有 `matchMedia`，而 `ui/sidebar` 的窄窗判据（`use-mobile` /
 * `use-narrow-nav`）在挂载时就要读它 —— 缺了会当场抛。桩只回答「不窄」：
 * 本文件判的是「标题在哪、名称行还在不在」，与窗口宽度无关。 */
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

afterEach(() => {
  cleanup();
  /* 面板开关是模块级 zustand store（ISSUE #5420 起两处入口共用），cleanup 不会
     复位它 —— 上一条用例点开面板后，下一条用例会被一个开着的 modal 抢走焦点。 */
  useLaunchTimingsEntryStore.getState().closePanel();
});

/* `next-themes` 在测试里没有 Provider，`useTheme()` 会回落到默认上下文（点一下
 * 什么都不发生），断言不到「按当前档反向翻」。这里换成可观测的桩。 */
const themeMock = vi.hoisted(() => ({
  resolvedTheme: "dark",
  setTheme: vi.fn(),
}));
vi.mock("next/navigation", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory13(),
);
vi.mock("next-themes", () => ({ useTheme: () => themeMock }));
/* 「ComfyUI 视图内切换按钮」的真实实现自带 tRPC / Toast 依赖；本文件只判 TopBar 的
 * 装配契约（这颗在哪个视图挂、哪个视图不挂），故换成可见桩。按钮自身的行为在
 * `ComfyuiViewSwitch.test.tsx` 判。 */
vi.mock("./ComfyuiViewSwitch", async () => {
  const { createElement } = await import("react");
  return {
    ComfyuiViewSwitch: () => createElement("div", { "data-testid": "comfyui-view-switch" }),
  };
});

/** 工具条里的 `SidebarTrigger` 依赖 `ui/sidebar` 的 context，得包一层 provider。 */
function renderTopBar(active: Parameters<typeof TopBar>[0]["active"]) {
  return render(
    <SidebarProvider>
      <TopBar active={active} onOpenSearch={vi.fn()} onOpenSettings={vi.fn()} />
    </SidebarProvider>,
  );
}

describe("TopBar", () => {
  it("渲染侧栏开合按钮与当前视图标题", () => {
    renderTopBar("history");
    expect(screen.getByText("历史")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toBeTruthy();
  });

  it("标题跟着当前视图走，未知视图回落到「工作区」", () => {
    const { unmount } = renderTopBar("workflows");
    expect(screen.getByText("工作流库")).toBeTruthy();
    unmount();

    renderTopBar("home");
    expect(screen.getByText("首页")).toBeTruthy();
  });

  /* 标题左侧那根短竖线的对齐契约（ISSUE #3587）：基元竖档默认 `self-stretch`，
     与显式 `h-4` 并存时按 flexbox 规则退化为顶对齐，线被钉在顶栏上沿成一截孤线。
     jsdom 判不了几何居中，但 cn 合并后的类名契约在：渲染结果必须带 `self-center`
     且不带 `self-stretch`（后者在场 = 覆盖没生效 = 回到钉上沿的形态）。 */
  it("开合按钮与标题之间的竖线是居中的短线，不是钉在上沿的一截", () => {
    renderTopBar("home");
    const divider = screen.getByRole("separator");
    expect(divider).toBeTruthy();
    expect(divider.className).toContain("data-vertical:self-center");
    expect(divider.className).not.toContain("self-stretch");
  });

  /* 视图说明问号：挂在顶栏标题右侧（不再放屏内页头 —— 那里会与页签重复一遍屏名，
     ISSUE #1693）。判据两条：有登记的视图（历史）渲染那颗按钮；没有登记的
     （首页）整个不渲染 —— 「没有说明的不显示」。 */
  it("有说明的视图在标题旁渲染「说明」问号；没有说明的视图不渲染", () => {
    const withHelp = renderTopBar("history");
    expect(screen.getByRole("button", { name: "说明" })).toBeTruthy();
    withHelp.unmount();

    /* 工作流库（#5342）：登记了在线 / 本地的设计意图说明，问号要在场。 */
    const workflows = renderTopBar("workflows");
    expect(screen.getByRole("button", { name: "说明" })).toBeTruthy();
    workflows.unmount();

    renderTopBar("home");
    expect(screen.queryByRole("button", { name: "说明" })).toBeNull();
  });

  /* 「ComfyUI 日志↔网页」切换按钮（ISSUE #6294 落点修正）：只在侧栏选中 ComfyUI
     这一视图时挂到标题右侧，其它视图不挂 —— 诉求原话「不是所有界面都显示」。 */
  it("ComfyUI 视图在标题右侧挂切换按钮，其它视图不挂（ISSUE #6294）", () => {
    const comfy = renderTopBar("comfyui");
    expect(screen.getByTestId("comfyui-view-switch")).toBeTruthy();
    comfy.unmount();

    renderTopBar("home");
    expect(screen.queryByTestId("comfyui-view-switch")).toBeNull();
  });

  /* ISSUE #1384：应用菜单那颗此前把 `<Hint>` 套在 `DropdownMenuTrigger` 的 `render` 里，menu 的触发 props
     （`aria-haspopup` / pointerdown）全被 `Hint` 吞掉 —— 按钮点不开。这里判 `aria-haspopup`：它是**渲染结果的
     属性**、不依赖 pointerdown，jsdom 也拿得到证据（「菜单真的弹出来」只能在真浏览器判，见 `e2e/top-bar-app-menu.spec.ts`）；
     `data-slot` 被 tooltip 接管属已知无害副作用，不判（规范 16 §16.2.3.2）。 */
  it("应用菜单是菜单触发按钮：menu 的触发 props 没被外层 Hint 吞掉", () => {
    renderTopBar("home");
    expect(screen.getByRole("button", { name: "应用菜单" })).toHaveAttribute(
      "aria-haspopup",
      "menu",
    );
  });

  /* ISSUE #5420：入口落点为「侧边栏常驻」时，右上角菜单不再重复列「启动耗时」——
     一个动作只留一个入口，两处都在会让用户以为是两个不同的面板。 */
  it("入口落点为侧边栏常驻时，应用菜单里不再出现「启动耗时」项", async () => {
    useLaunchTimingsEntryStore.getState().setPlacement("sidebar");
    renderTopBar("home");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "应用菜单" }));
    expect(screen.queryByRole("menuitem", { name: "启动耗时" })).toBeNull();
    /* 复位，免得污染同文件后续用例。 */
    useLaunchTimingsEntryStore.getState().setPlacement("menu");
  });

  it("全局搜索按钮回抛 onOpenSearch", () => {
    const onOpenSearch = vi.fn();
    render(
      <SidebarProvider>
        <TopBar active="home" onOpenSearch={onOpenSearch} onOpenSettings={vi.fn()} />
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "全局搜索 搜索 ⌘ K" }));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it("光暗按钮按当前档反向翻 —— 不是固定写死某一档", () => {
    /* 每次都要重新渲染：改桩对象的值不会让已挂载的组件重取 `useTheme()`，
       第二次点击仍会读到旧档（那不是被测行为，是夹具在骗自己）。 */
    themeMock.resolvedTheme = "dark";
    const first = renderTopBar("home");
    fireEvent.click(screen.getByRole("button", { name: "切换深浅色" }));
    expect(themeMock.setTheme).toHaveBeenLastCalledWith("light");
    first.unmount();

    themeMock.resolvedTheme = "light";
    renderTopBar("home");
    fireEvent.click(screen.getByRole("button", { name: "切换深浅色" }));
    expect(themeMock.setTheme).toHaveBeenLastCalledWith("dark");
    cleanup();
  });

  /* 两枚图标**同时**在 DOM 里，靠 `dark:` 变体决定谁可见。若改成按 `resolvedTheme`
     条件渲染，服务端与首帧那个值是 undefined —— 按钮会在 hydration 后跳一下，
     而这正是 next-themes 文档要求 suppressHydrationWarning 的那类问题。 */
  it("太阳与月亮同时存在，可见性交给 CSS（不靠首帧未定的 resolvedTheme）", () => {
    const { container } = renderTopBar("home");
    const icons = container.querySelectorAll("svg");
    const sun = container.querySelector(String.raw`svg.dark\:hidden`);
    const moon = container.querySelector(String.raw`svg.hidden.dark\:block`);
    expect(sun).toBeTruthy();
    expect(moon).toBeTruthy();
    expect(icons.length).toBeGreaterThanOrEqual(2);
  });

  /* 启动耗时时间线（#4522）：应用菜单里的「启动耗时」项点开**独立**面板，
   * 不再挤在日志面板里。jsdom 没有启动读数（取数回落空态），这里判
   * 「菜单项在场 + 点了面板真开」；时间线内容细节由 LaunchTimingsPanel.test.tsx 自判。 */
  it("应用菜单里有「启动耗时」项，点开独立的启动耗时时间线面板", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ phases: null, totalMs: null }), { status: 200 }),
    );
    renderTopBar("home");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "应用菜单" }));
    const item = await screen.findByRole("menuitem", { name: "启动耗时" });
    await user.click(item);
    await waitFor(() => {
      expect(screen.getByText("暂无启动耗时读数")).toBeInTheDocument();
    });
  });
});

describe("AppShell 侧栏头部", () => {
  it("不再渲染应用名那一行（名称行整条移除，不占纵向空间）", () => {
    render(
      /* 「项目」分组挂了 useToast（删除回执）：按应用真实层级包上 Provider。 */
      <ToastProvider>
        <AppShell
          active="home"
          activeProjectId={null}
          onOpenProject={vi.fn()}
          onOpenSettings={vi.fn()}
          onSelect={vi.fn()}
          onShowAllProjects={vi.fn()}
          projects={[]}
        >
          <div />
        </AppShell>
      </ToastProvider>,
    );
    expect(screen.queryByText("Comfy-APP")).toBeNull();
    /* 侧栏头部整个不在了 —— 全局项直接顶着侧栏顶起（否则会留一条空的 header 内边距）。 */
    expect(document.querySelector('[data-slot="sidebar-header"]')).toBeNull();
    /* 全局项本身照旧：搬走的只有应用名，导航一个都没少。 */
    expect(screen.getByRole("button", { name: "首页" })).toBeTruthy();
  });
});
