/**
 * 侧栏「临时页签」组（ISSUE #4770）：顶部页签栏退役后，已打开的页签改在左侧栏列出。
 * 判用户能看见的结构（规范 11.2）：组里列了谁、当前页高亮、点关闭把 key 交给
 * `onCloseViewTab`、桌面壳 iframe 页签同组列出且可切可关。
 * 首页是固定页签（侧栏常驻项），不进这一组。
 * ComfyUI 网页页签是例外（ISSUE #6294 落点修正）：它不再进「临时页签」组，而是收进
 * 侧栏「ComfyUI」视图内部、由顶栏标题右侧的切换按钮来回切；其它 iframe 页签仍照常列。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";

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

const MAIN_ONLY = {
  tabs: [{ id: MAIN_TAB_ID, label: "主应用", url: null, closable: false }],
  activeTabId: MAIN_TAB_ID,
};

/** 主应用 + 一个已打开的 ComfyUI iframe 页签（当前停在主应用）。 */
const WITH_COMFY = {
  tabs: [
    { id: MAIN_TAB_ID, label: "主应用", url: null, closable: false },
    { id: "comfyui", label: "ComfyUI", url: "http://127.0.0.1:8188", closable: true },
  ],
  activeTabId: MAIN_TAB_ID,
};

/** 主应用 + 一个「非 ComfyUI」的 iframe 页签：用来证明「临时页签」组仍照常列
 *  其它内嵌页签，本轮只把 ComfyUI 那一枚特例收进视图内部（ISSUE #6294）。 */
const WITH_PREVIEW = {
  tabs: [
    { id: MAIN_TAB_ID, label: "主应用", url: null, closable: false },
    { id: "preview", label: "预览页", url: "http://127.0.0.1:9000", closable: true },
  ],
  activeTabId: MAIN_TAB_ID,
};

afterEach(() => {
  cleanup();
  useShellTabs.setState(MAIN_ONLY);
});

/** 造一组页签（全局项 projectId 为 null，项目类带项目 id）。 */
function tabsOf(...specs: Array<[WorkspaceView, string | null]>): Array<ViewTab> {
  return specs.map(([view, projectId]) => ({
    key: tabKey(view, projectId),
    projectId,
    view,
  }));
}

function renderShell(
  opts: {
    active?: WorkspaceView;
    activeViewKey?: string;
    children?: ReactNode;
    openableViews?: Array<{ label: string; view: WorkspaceView }>;
    tabs?: Array<ViewTab>;
  } = {},
) {
  const handlers = {
    onCloseViewTab: vi.fn(),
    onOpenView: vi.fn(),
    onSelectViewTab: vi.fn(),
  };
  render(
    /* 「项目」分组挂了 useToast（删除回执）：按应用真实层级包上 Provider。 */
    <ToastProvider>
      <AppShell
        active={opts.active ?? "home"}
        activeProjectId="p1"
        {...(opts.activeViewKey === undefined ? {} : { activeViewKey: opts.activeViewKey })}
        onCloseViewTab={handlers.onCloseViewTab}
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenView={handlers.onOpenView}
        onSelect={vi.fn()}
        onSelectViewTab={handlers.onSelectViewTab}
        onShowAllProjects={vi.fn()}
        {...(opts.openableViews === undefined ? {} : { openableViews: opts.openableViews })}
        projectNameOf={(id) => (id === "p1" ? "雾中来信" : null)}
        projects={[{ id: "p1", name: "雾中来信" }]}
        viewTabs={opts.tabs ?? []}
      >
        {opts.children ?? <div />}
      </AppShell>
    </ToastProvider>,
  );
  return handlers;
}

/** 「临时页签」分组容器（按组标签定位）。 */
function tempGroup(): HTMLElement {
  const label = screen.getByText("临时页签");
  const group = label.closest('[data-slot="sidebar-group"]');
  if (!(group instanceof HTMLElement)) {
    throw new Error("没找到「临时页签」分组容器");
  }
  return group;
}

/**
 * 组内按可访问名找按钮。**必须 scoped**：全局导航里也有「ComfyUI」「设置」等同名项，
 * 全局查询会撞 multiple elements（撞上的还是另一条路 —— 点它走的是 onSelect 而非页签切换）。
 */
function tempButton(name: string): HTMLElement {
  const btn = [...tempGroup().querySelectorAll("button")].find((candidate) =>
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    (candidate.getAttribute("aria-label") ?? candidate.textContent ?? "").includes(name),
  );
  if (!(btn instanceof HTMLElement)) {
    throw new Error(`「临时页签」组里没找到按钮：${name}`);
  }
  return btn;
}

describe("侧栏「临时页签」组（ISSUE #4770 / #4798）", () => {
  it("只列瞬时页签；项目类页签不进这一组（ISSUE #4798：项目在「项目」分组已有打开态）", () => {
    renderShell({
      activeViewKey: tabKey("workshop", "p1"),
      tabs: tabsOf(["home", null], ["settings", null], ["workshop", "p1"]),
    });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const names = [...tempGroup().querySelectorAll("button")].map((btn) => btn.textContent ?? "");
    expect(names.some((name) => name.includes("设置"))).toBe(true);
    expect(names.some((name) => name.includes("工坊·雾中来信"))).toBe(false);
    /* 首页是侧栏常驻项：不进这一组重复列。 */
    expect(names.some((name) => name.includes("首页"))).toBe(false);
  });

  it("只开着项目页签时整组不渲染（项目不该在临时页签组里出现）", () => {
    renderShell({
      activeViewKey: tabKey("workshop", "p1"),
      tabs: tabsOf(["home", null], ["workshop", "p1"]),
    });
    expect(screen.queryByText("临时页签")).toBeNull();
  });

  it("「所有项目」（works）页签也不进这一组（ISSUE #6232：头行是它的常驻代表）", () => {
    renderShell({
      activeViewKey: tabKey("works", null),
      tabs: tabsOf(["home", null], ["works", null]),
    });
    /* 只剩首页（常驻）时无可列 ⇒ 整组不渲染。 */
    expect(screen.queryByText("临时页签")).toBeNull();
  });

  it("当前页高亮（data-active），点某一页把 key 交给 onSelectViewTab", () => {
    const { onSelectViewTab } = renderShell({
      activeViewKey: tabKey("settings", null),
      tabs: tabsOf(["home", null], ["settings", null], ["workshop", "p1"]),
    });
    expect(tempButton("设置").dataset["active"]).toBeDefined();

    fireEvent.click(tempButton("设置"));
    expect(onSelectViewTab).toHaveBeenCalledWith(tabKey("settings", null));
  });

  it("可关页签有关闭按钮，点它把 key 交给 onCloseViewTab；首页没有关闭按钮", () => {
    const { onCloseViewTab } = renderShell({
      activeViewKey: tabKey("settings", null),
      tabs: tabsOf(["home", null], ["settings", null], ["workshop", "p1"]),
    });
    fireEvent.pointerDown(tempButton("关闭 设置 页签"));
    expect(onCloseViewTab).toHaveBeenCalledWith(tabKey("settings", null));
    /* 首页固定页签：组里不列它，自然也没有它的关闭按钮。 */
    expect(screen.queryByRole("button", { name: "关闭 首页 页签" })).toBeNull();
  });

  it("「+」菜单在组内，点选项走 onOpenView", () => {
    const { onOpenView } = renderShell({
      activeViewKey: tabKey("settings", null),
      tabs: tabsOf(["home", null], ["settings", null]),
      openableViews: [
        { label: "画布", view: "canvas" },
        { label: "产出", view: "outputs" },
      ],
    });
    const trigger = tempButton("打开视图");
    /* jsdom 里点开下拉后选项挂在 portal，点它走 onOpenView。 */
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "画布" }));
    expect(onOpenView).toHaveBeenCalledWith("canvas");
  });

  it("ComfyUI iframe 页签不再进「临时页签」组（ISSUE #6294：收进 ComfyUI 视图内部）", () => {
    useShellTabs.setState(WITH_COMFY);
    renderShell({
      activeViewKey: tabKey("settings", null),
      tabs: tabsOf(["home", null], ["settings", null]),
    });
    /* 组里照常列瞬时页（设置），但不列 ComfyUI 那一枚 iframe 页签。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const names = [...tempGroup().querySelectorAll("button")].map((btn) => btn.textContent ?? "");
    expect(names.some((name) => name.includes("设置"))).toBe(true);
    expect(names.some((name) => name.includes("ComfyUI"))).toBe(false);
    /* 但 iframe 仍照常挂载渲染在内容列 —— 收进视图内部不等于不再内嵌。 */
    expect(screen.getByTitle("ComfyUI").tagName).toBe("IFRAME");
  });

  it("其它桌面壳 iframe 页签（非 ComfyUI）仍同组列出；它激活时视图页签不亮", () => {
    useShellTabs.setState({ ...WITH_PREVIEW, activeTabId: "preview" });
    renderShell({
      activeViewKey: tabKey("settings", null),
      tabs: tabsOf(["home", null], ["settings", null]),
    });
    expect(tempButton("预览页").dataset["active"]).toBeDefined();
    /* iframe 页签激活时，主应用整体被盖住 —— 视图页签即使是 activeViewKey 也不亮。 */
    expect(tempButton("设置").dataset["active"]).toBeUndefined();
  });

  it("点其它 iframe 页签切换它，点它的关闭按钮关掉它（走 shell-tabs-store）", () => {
    useShellTabs.setState(WITH_PREVIEW);
    renderShell({
      activeViewKey: tabKey("settings", null),
      tabs: tabsOf(["home", null], ["settings", null]),
    });
    fireEvent.click(tempButton("预览页"));
    expect(useShellTabs.getState().activeTabId).toBe("preview");

    fireEvent.pointerDown(tempButton("关闭 预览页 页签"));
    expect(useShellTabs.getState().tabs.some((tab) => tab.id === "preview")).toBe(false);
  });

  it("行的悬停反馈只认本行（group/row），不吃外层 menu-item 组（ISSUE #6282）", () => {
    useShellTabs.setState(WITH_PREVIEW);
    renderShell({
      activeViewKey: tabKey("settings", null),
      tabs: tabsOf(["home", null], ["settings", null]),
    });
    /* 关闭钮的浮现组名与行底悬停色必须同源：任一处退回 `menu-item` 都会让
       「指针在哪一行」这件事失效（折叠轨上尤其明显，这是用户报的现场）。 */
    for (const name of ["设置", "预览页"]) {
      const row = tempButton(name);
      expect(row.className).toContain("group-hover/row:bg-sidebar-accent");
      expect(row.className).not.toContain("group-hover/menu-item:");
      expect(row.closest('[data-slot="sidebar-menu-item"]')?.className).toContain("group/row");
    }
    const closeBtn = tempButton("关闭 设置 页签");
    expect(closeBtn.className).toContain("group-hover/row:opacity-100");
    expect(closeBtn.className).toContain("group-focus-within/row:opacity-100");
    expect(closeBtn.className).not.toContain("group-hover/menu-item:");
  });

  it("没有要列的页签时整组不渲染（不给侧栏添空分组）", () => {
    renderShell({ active: "home", tabs: tabsOf(["home", null]) });
    expect(screen.queryByText("临时页签")).toBeNull();
  });
});

describe("iframe 页签激活时外壳仍可见（ISSUE #4898）", () => {
  /** 主应用 + 一个已打开的 ComfyUI iframe 页签（当前停在 ComfyUI 上）。 */
  const COMFY_ACTIVE = {
    tabs: [
      { id: MAIN_TAB_ID, label: "主应用", url: null, closable: false },
      { id: "comfyui", label: "ComfyUI", url: "http://127.0.0.1:8188", closable: true },
    ],
    activeTabId: "comfyui",
  };

  it("ComfyUI 页签激活：侧栏不被整棵藏、iframe 落内容列、主应用内容让位（ISSUE #4898）", () => {
    useShellTabs.setState(COMFY_ACTIVE);
    renderShell({
      active: "home",
      tabs: tabsOf(["home", null]),
      children: <div data-testid="main-content">主应用内容</div>,
    });
    /* 侧栏（导航 + 切换器宿主）不被整棵 `hidden` —— 此前 iframe 激活时整棵壳被藏，
       用户被困。ComfyUI 收进视图内部后「临时页签」组不再列它，这里改用侧栏头部那颗
       「主页」按钮在场来证明侧栏仍渲染（active=home 时顶栏标题也叫「首页」，按文本
       查会撞两处）；桌面壳里 comfyui 视图的切回入口是顶栏那枚切换按钮（见
       `ComfyuiViewSwitch.test.tsx`）。 */
    expect(screen.getByRole("button", { name: "主页" })).toBeTruthy();
    /* iframe 渲染在内容列里（title = 页签名），不再是整窗覆盖。 */
    expect(screen.getByTitle("ComfyUI").tagName).toBe("IFRAME");
    /* 主应用内容让位：CSS 隐藏（保持挂载），不是卸载。 */
    expect(screen.getByTestId("main-content").closest(".hidden")).not.toBeNull();
  });

  it("切回主应用：主应用内容恢复可见，iframe 仍挂载（hidden + aria-hidden，不重载）", () => {
    useShellTabs.setState(COMFY_ACTIVE);
    renderShell({
      active: "home",
      tabs: tabsOf(["home", null]),
      children: <div data-testid="main-content">主应用内容</div>,
    });
    act(() => {
      useShellTabs.getState().activateTab(MAIN_TAB_ID);
    });
    expect(screen.getByTestId("main-content").closest(".hidden")).toBeNull();
    const frame = screen.getByTitle("ComfyUI");
    const host = frame.closest("div");
    expect(host?.className).toContain("hidden");
    expect(host?.getAttribute("aria-hidden")).toBe("true");
    expect(frame.tagName).toBe("IFRAME");
  });
});
