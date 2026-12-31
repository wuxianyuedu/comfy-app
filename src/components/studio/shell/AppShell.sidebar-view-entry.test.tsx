/**
 * 侧栏「模型适配 / 模式契约」的接线判据：它们由全局浮层入口改成**视图页签**（与设置、控制台同族），
 * 因两者与项目无关、且配适配器要来回对照工作流库。用例锁入口在侧栏、点击走 `onSelect(view)`、参与
 * 高亮、渲染只在 `workspace/page.tsx`。反面（#1784）：设置**不该**在侧栏，两侧都不渲染、仍转给顶栏。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AppShell } from "./AppShell";
import { ToastProvider } from "../panels/ToastProvider";
import type { WorkspaceView } from "../panels/NavItems";

/* CommandPalette 新增的「其他」组用 useRouter 导航：测试环境没有 App Router 上下文，按
 * BrowserStatusBar 用例的同一约定在渲染入口 mock 掉（真实链路在 workspace 页里）。 */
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

function renderShell(active: WorkspaceView = "workshop") {
  const onSelect = vi.fn();
  render(
    /* 「项目」分组挂了 useToast（删除回执）：按应用真实层级包上 Provider。 */
    <ToastProvider>
      <AppShell
        active={active}
        activeProjectId="p1"
        onOpenProject={vi.fn()}
        onOpenSettings={vi.fn()}
        onSelect={onSelect}
        onShowAllProjects={vi.fn()}
        projects={[]}
      >
        <div />
      </AppShell>
    </ToastProvider>,
  );
  return onSelect;
}

describe("侧栏的模型适配 / 模式契约入口", () => {
  it("两项都在侧栏里，且是带文字的按钮（不是只留一个图标）", () => {
    renderShell();
    for (const label of ["模型适配", "模式契约"]) {
      const btn = screen.getByRole("button", { name: label });
      expect(btn.textContent).toContain(label);
    }
  });

  it("点击走 onSelect(视图 id) —— 与别的视图同一条切换路径", () => {
    const onSelect = renderShell();

    fireEvent.click(screen.getByRole("button", { name: "模型适配" }));
    expect(onSelect).toHaveBeenCalledWith("model-adapters");

    fireEvent.click(screen.getByRole("button", { name: "模式契约" }));
    expect(onSelect).toHaveBeenCalledWith("mode-contract");
  });

  it("当前视图就是它时参与高亮（旧形态下它们不是视图，这条判据方向正相反）", () => {
    renderShell("model-adapters");
    const adapters = screen.getByRole("button", { name: "模型适配" });
    const contract = screen.getByRole("button", { name: "模式契约" });
    /* `ui/sidebar` 只在 active 为真时挂 `data-active` —— 缺席即「不在这」。
       两条一起判还反证了「两项被同一份状态一起点亮」：只点亮当前那一个。 */
    expect(adapters.dataset["active"] !== undefined).toBe(true);
    expect(contract.dataset["active"] !== undefined).toBe(false);
  });

  it("外壳不再持有这两个视图的渲染路径（渲染只在该视图该在的地方）", () => {
    /* 读源码文本判，而不是只判渲染结果：旧形态是「外壳 lazy 两份弹窗 + 一个 overlay
       状态 + 两处条件渲染」。哪天有人图省事把弹窗壳加回外壳（侧栏点击就在手边），
       侧栏那条路会开弹窗、工坊 / 工作流库那两条路会切页签 —— 同一个功能两种
       「开没开」的真相，正是这一刀要消掉的形状。运行时判据抓不到「外壳里多挂了一份
       当前没点开的弹窗」。 */
    const source = readFileSync(path.resolve(import.meta.dirname, "AppShell.tsx"), "utf8");
    for (const retired of [
      "ModelAdaptersView",
      "ModeContractView",
      "WorkshopModelAdapterModal",
      "ModeContractDialog",
    ]) {
      expect(source, `AppShell 里不该再出现 ${retired}`).not.toContain(retired);
    }
  });
});

describe("资产库入口（ISSUE #4868 占位转正）", () => {
  it("侧栏可用：点击切到 assets 视图，不再是禁用占位", () => {
    const onSelect = renderShell();
    const btn = screen.getByRole("button", { name: /资产/ });
    expect(btn.textContent).toContain("资产库");
    /* 已启用：占位期的禁用标记（Base UI 的 data-trigger-disabled）不再出现；
       置灰与否不再看 className（基类里本就有 disabled:opacity-50 变体）。 */
    expect(btn.dataset["triggerDisabled"]).toBeUndefined();

    fireEvent.click(btn);
    expect(onSelect).toHaveBeenCalledWith("assets");
  });
});

describe("设置不在侧栏（ISSUE #1784：入口收归顶栏）", () => {
  it("侧栏列表里没有「设置」这一项；顶栏有直达的设置图标（ISSUE #3789）", () => {
    renderShell();
    /* 侧栏那几项都是带文字的按钮；撤掉之后按名字查应该一个都查不到。
       注意不能用 `onOpenSettings` 的回调次数代替 —— 那是顶栏的路径，
       与侧栏无关（下面那条正是要把它分开判）。 */
    const sidebarItems = screen
      .getAllByRole("listitem")
      .filter((item) => item.dataset["sidebar"] === "menu-item");
    expect(sidebarItems.filter((item) => item.textContent.includes("设置"))).toEqual([]);
    /* 顶栏右上角现在有**直达**的「设置」图标按钮（ISSUE #3789：不必再点
       应用菜单 → 设置 两次）；应用菜单里的「设置」项也仍在。 */
    expect(screen.getByRole("button", { name: "设置" })).toBeInTheDocument();
  });

  it("侧栏底部那枚「设置」也不在了（三处入口收成一处）", () => {
    const source = readFileSync(path.resolve(import.meta.dirname, "AppShell.tsx"), "utf8");
    /* 运行时判据抓不到「这里原本有个按钮、现在只是没渲染」——判源码文本更贴题：
       `SidebarFooter` 一旦回来，八成也会把底部那颗按钮带回来。 */
    expect(source).not.toContain("SidebarFooter");
  });

  it("撤的是入口不是能力：`onOpenSettings` 仍然传给顶栏", () => {
    const source = readFileSync(path.resolve(import.meta.dirname, "AppShell.tsx"), "utf8");
    expect(source).toContain("onOpenSettings={onOpenSettings}");
  });
});

describe("首页选中态（#5689）", () => {
  it("当前视图是首页时，首页项与其它项一样挂 data-active", () => {
    renderShell("home");
    expect(screen.getByRole("button", { name: "首页" }).dataset["active"]).toBe("");
  });

  it("当前视图不是首页时，首页项不挂 data-active；命中的那一项照常挂", () => {
    renderShell("models");
    expect(screen.getByRole("button", { name: "首页" }).dataset["active"]).toBeUndefined();
    expect(screen.getByRole("button", { name: "模型" }).dataset["active"] !== undefined).toBe(true);
  });
});
