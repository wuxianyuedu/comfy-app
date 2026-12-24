/**
 * 精简窗口标题行（整屏路由页自带的那条 chrome）的契约，ISSUE #1794 第二次修正：错误页 / 404 / 登录页显示时 `ShellTabs` 整个卸载，
 *「让位」让出的是一条不在 DOM 里的标题行 —— 正确形态是这些页面**自带**标题行。四条：壳态渲染且有 `data-slot="title-bar"` 与三个
 * 可访问名正确的按钮；拖拽空白区必须 `flex-1` 排在按钮前（ISSUE #1918）；非壳态不渲染；壳形态直接打 `__TAURI_INTERNALS__` 标记、不 mock。
 *  ISSUE #3824 追加：chrome 样式与主窗口 `TitleBar` **同源**（`WINDOW_CHROME_CLASS`）；`ShellFullPage` 打 `data-chrome-layout="full"` 而不再打 `data-shell`。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CHROME_LAYOUT_FULL, WINDOW_CHROME_CLASS } from "~/lib/full-screen-layer";

import { ShellFullPage } from "../shell/ShellFullPage.tsx";
import { WindowTitleBar } from "./WindowTitleBar";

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

afterEach(() => {
  cleanup();
  setShellForm(false);
});

describe("WindowTitleBar", () => {
  it("壳态渲染标题行与三个窗口按钮（可访问名取自窗口按钮标签表）", () => {
    setShellForm(true);
    render(<WindowTitleBar />);
    /* `data-slot` 与 `TitleBar` 一致 —— e2e（overlay-boundary.spec.ts）
       按它断言「应用顶部这条 chrome 在不在」。 */
    expect(document.querySelector('[data-slot="title-bar"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: "最小化" })).toBeTruthy();
    /* 初始未最大化 → 按钮语义是「最大化」（不是「向下还原」）。 */
    expect(screen.getByRole("button", { name: "最大化" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
  });

  it("壳态标题行的 chrome 样式与主窗口 `TitleBar` 同源（ISSUE #3824）", () => {
    /* 契约：底色 / 边框 / 高度 / 层级 / 内边距都取自 `WINDOW_CHROME_CLASS`。
       此前这里写作 `bg-panel border-border-subtle`，与主窗口的
       `bg-sidebar/40 border-border` 差一档，切页那一帧那 160px 左段会跳色。 */
    setShellForm(true);
    render(<WindowTitleBar />);
    const bar = document.querySelector('[data-slot="title-bar"]');
    expect(bar).toBeTruthy();
    const classList = (bar?.getAttribute("class") ?? "").split(/\s+/);
    for (const token of WINDOW_CHROME_CLASS.split(/\s+/)) {
      expect(classList, `整屏页标题行缺 chrome 契约成员：${token}`).toContain(token);
    }
    /* 曾漂移的两枚不该回来。 */
    expect(classList).not.toContain("bg-panel");
    expect(classList).not.toContain("border-border-subtle");
    /* 三颗窗口按钮的 `data-no-drag` 仍在（#310 / #1918 的历史修法不许被「统一」误删）。 */
    expect(document.querySelectorAll('[data-slot="title-bar"] button[data-no-drag]')).toHaveLength(
      3,
    );
  });

  it("按钮落在标题行右端：控件之前有一格 flex-1 拖拽空白区", () => {
    setShellForm(true);
    render(<WindowTitleBar />);
    const bar = document.querySelector('[data-slot="title-bar"]');
    expect(bar).toBeTruthy();
    /* 标题行的直接子元素按顺序：先拖拽空白区（`flex-1`，把按钮顶到右端），
       再是三个按钮所在的控件容器。少了前者，`items-stretch` 的 flex 行会把
       `shrink-0` 的按钮放在 flex-start —— 就是用户看到的左上角。 */
    const children = [...(bar?.children ?? [])];
    expect(children).toHaveLength(2);
    const [spacer, controls] = children;
    if (!(spacer instanceof Element) || !(controls instanceof Element)) {
      throw new Error("标题行的两个直接子元素应当是 Element");
    }
    expect(spacer.className).toContain("flex-1");
    expect(spacer.getAttribute("aria-hidden")).toBe("true");
    /* 按钮确实在**后**那一格里（顺序即位置：flex 行按 DOM 顺序摆放）。 */
    expect(controls.contains(screen.getByRole("button", { name: "关闭" }))).toBe(true);
  });

  it("点窗口按钮不炸（壳内降级路径静默，页面该干什么干什么）", () => {
    setShellForm(true);
    render(<WindowTitleBar />);
    /* jsdom 里 `@tauri-apps/api/window` 的 import 会失败并被 catch —— 这里判的
       正是「点了没有未处理拒绝把测试炸掉」。 */
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "最小化" }));
    fireEvent.click(screen.getByRole("button", { name: "最大化" }));
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
  });

  it("非壳态不渲染标题行（系统窗口自带，不重复不占位）", () => {
    setShellForm(false);
    render(<WindowTitleBar />);
    expect(document.querySelector('[data-slot="title-bar"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull();
  });
});

describe("ShellFullPage", () => {
  it("壳态自带标题行并给子树打 data-chrome-layout=full（ISSUE #3824：布局标记取代旧 data-shell）", () => {
    setShellForm(true);
    const { container } = render(
      <ShellFullPage>
        <p>整屏页内容</p>
      </ShellFullPage>,
    );
    /* 新标记：语义是「此处没有侧栏，故横条全宽」。旧 `data-shell` 已下线，`globals.css`
       里那条把 `data-shell` 当选中前缀的侧栏让位规则一并删除——它从来没被命中过。 */
    const root = container.querySelector(`[data-chrome-layout="${CHROME_LAYOUT_FULL}"]`);
    expect(root).toBeTruthy();
    expect(container.querySelector("[data-shell]")).toBeNull();
    expect(document.querySelector('[data-slot="title-bar"]')).toBeTruthy();
    /* 内容照旧渲染 —— 标题行是 chrome，不吞内容。 */
    expect(screen.getByText("整屏页内容")).toBeTruthy();
  });

  it("非壳态只有内容容器（无标题行、无 chrome 布局标记）", () => {
    setShellForm(false);
    const { container } = render(
      <ShellFullPage>
        <p>整屏页内容</p>
      </ShellFullPage>,
    );
    expect(container.querySelector("[data-chrome-layout]")).toBeNull();
    expect(container.querySelector("[data-shell]")).toBeNull();
    expect(document.querySelector('[data-slot="title-bar"]')).toBeNull();
    expect(screen.getByText("整屏页内容")).toBeTruthy();
  });
});
