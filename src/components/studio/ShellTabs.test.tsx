/**
 * `ShellTabs` 的壳层契约：标题行经插槽落进内容列（ISSUE #3807）、主窗口不打 `data-shell`
 * 也不打 `data-chrome-layout`（ISSUE #3824：整屏页独有的布局标记只属于 `ShellFullPage`）；
 * 两种形态下都只渲染 `children`、不自己画页签栏。
 * iframe 页签的内容契约（#1244）在 `ShellTabContent.test.tsx`；「iframe 激活时
 * 侧栏仍可见、主应用内容让位」的装配判据在 `AppShell.sidebar-temp-tabs.test.tsx`
 * （ISSUE #4898：ShellTabs 不再在 iframe 激活时隐藏整棵 children）。
 */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { WINDOW_CHROME_CLASS } from "~/lib/full-screen-layer";

/* 标题行左侧的「主应用 ↔ ComfyUI 网页」切换（ISSUE #6294）要 tRPC + Toast：本文件判的是
 * 壳层边界（标题行去哪、打不打标记），不判那一颗的行为 —— 它的用例在
 * `TitleBarShellSwitch.test.tsx`。这里按「浏览器形态」渲染它（`visible` 为假 ⇒ 不渲染）。 */
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined, isPending: true, refetch: () => Promise.resolve() }),
}));

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    setting: { comfyStatus: { queryOptions: () => ({}) } },
  }),
}));

vi.mock("~/components/studio/ToastProvider", () => ({
  useToast: () => ({ error: () => undefined, success: () => undefined }),
}));

import { ShellTabs } from "./ShellTabs";
import { useTitleBarSlot } from "./TitleBarSlot";

/** 摆形态：`true` = 桌面壳（打 Tauri 注入的全局标记），`false` = 浏览器 / dev。 */
function setShellForm(on: boolean) {
  if (on) {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: { invoke: () => null, transformCallback: () => 0 },
    });
  } else {
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  }
}

/** 真实装配里消费插槽的是 `AppShell` 的 `SidebarInset`，这里用一层薄宿主扮它。 */
function TitleBarHost({ children }: { children: ReactNode }) {
  const slot = useTitleBarSlot();
  return (
    <>
      <div data-testid="title-bar-host">{slot}</div>
      {children}
    </>
  );
}

/** 挂一棵空壳。 */
function mountTabs() {
  return render(
    <ShellTabs>
      <TitleBarHost>
        <div data-testid="main-content">主应用内容</div>
      </TitleBarHost>
    </ShellTabs>,
  );
}

afterEach(() => {
  cleanup();
  setShellForm(false);
});

describe("ShellTabs · 壳层边界", () => {
  it("壳态标题行走插槽落进内容列，主窗口不打 data-shell 也不打 chrome 布局标记（ISSUE #3807 / #3824）", () => {
    setShellForm(true);
    const view = mountTabs();
    try {
      /* 主窗口既不该再打旧的 `data-shell`（会让 `globals.css` 把 fixed 侧栏下移 36px），
       * 也不该打 ISSUE #3824 的新标记 `data-chrome-layout`——那是整屏路由页独有的
       * 「此处无侧栏，故横条全宽」形态。两处任一回来，首页都不再贴顶。 */
      expect(view.container.querySelector("[data-shell]")).toBeNull();
      expect(view.container.querySelector("[data-chrome-layout]")).toBeNull();
      /* 标题行确实被消费到了内容列那一侧，而不是被顺手丢掉 —— 窗口按钮与拖拽区
       * 还挂在这条标题行上（页签已在侧栏「临时页签」组，ISSUE #4770）。 */
      const host = screen.getByTestId("title-bar-host");
      const titleBar = host.querySelector('[data-slot="title-bar"]');
      expect(titleBar).not.toBeNull();
      /* chrome 样式与整屏页 `WindowTitleBar` 同源（ISSUE #3824）：契约里的每一枚
       * class 都必须在；曾漂移的 `bg-panel` / `border-border-subtle` 不许回来。 */
      const classList = (titleBar?.getAttribute("class") ?? "").split(/\s+/);
      for (const token of WINDOW_CHROME_CLASS.split(/\s+/)) {
        expect(classList, `主窗口标题行缺 chrome 契约成员：${token}`).toContain(token);
      }
      expect(classList).not.toContain("bg-panel");
      expect(classList).not.toContain("border-border-subtle");
      /* 三颗窗口按钮仍挂在这条标题行上 —— 无边框窗口的最小化 / 最大化 / 关闭
       * 没有因为「搬到内容列」而丢掉（判据见 `WindowControls`）。标题行左侧那枚
       * 「主应用 ↔ ComfyUI 网页」切换（ISSUE #6294）同样带 data-no-drag，所以数的是
       * 「窗口按钮那三个」：它的用例在 `TitleBarShellSwitch.test.tsx`。 */
      const noDrag = [...titleBar!.querySelectorAll("button[data-no-drag]")].map(
        (btn) => btn.getAttribute("aria-label") ?? "",
      );
      expect(noDrag).toEqual(expect.arrayContaining(["最小化", "最大化", "关闭"]));
    } finally {
      view.unmount();
    }
  });

  it("两种形态都只渲染 children、不画应用内页签栏，也不在这里藏主应用（ISSUE #4898）", () => {
    for (const shellForm of [true, false]) {
      setShellForm(shellForm);
      const view = mountTabs();
      try {
        /* 主应用内容恒可见：iframe 页签激活时的让位发生在 `AppShell` 内容列，
         * 不再是「整棵 children 被 `hidden`」（那会把侧栏切换器与窗口按钮一起
         * 藏掉，用户切不回主应用）。 */
        expect(screen.getByTestId("main-content")).not.toBeNull();
        expect(screen.getByTestId("main-content").closest(".hidden")).toBeNull();
        /* 浏览器自带页签栏，应用内再画一条既占纵向空间又与原生重复；
         * iframe 页签内容也归 `AppShell` 内容列（`ShellTabContent`），不在这层。 */
        expect(view.container.querySelectorAll(String.raw`[role="tablist"]`)).toHaveLength(0);
        expect(view.container.querySelectorAll("iframe")).toHaveLength(0);
      } finally {
        view.unmount();
      }
    }
  });
});
