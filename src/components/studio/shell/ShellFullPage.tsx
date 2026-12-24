"use client";

import type { ReactNode } from "react";

import { CHROME_LAYOUT_FULL } from "~/lib/full-screen-layer";
import { cn } from "~/lib/utils";

import { WindowTitleBar } from "../panels/WindowTitleBar.tsx";
import { useTitleBarTabsActive } from "../hooks/use-title-bar-tabs-active.ts";

/**
 * 整屏路由页的外壳 —— 错误页 / 404 / 全局错误 / 登录页 / 挂载加载态共用。这些页面显示时替换掉 `app/layout` 的**整个 children**，`ShellTabs`（含 `TitleBar` 与右上角窗口按钮）跟着卸载：ISSUE #1794 的修法（`FULL_PAGE_CLEARANCE_CLASS` 的 `top-title-bar`）让出的是**已不在 DOM 里**的标题行 —— 按钮不是被盖住，是整排消失；正确形态是页面**自带**一条精简标题行（`WindowTitleBar`）。
 * 结构：`flex-col` + `h-dvh`（不用 `h-screen` 字面量：`check-title-bar-clearance.cjs` 第四条禁 `src/app/**` 写视口高度）→ 标题行（仅壳态）→ `flex-1 min-h-0 overflow-y-auto` 内容区（自己滚，多出来的不被裁）。
 * `data-chrome-layout="full"` 只在这类整屏页上打（ISSUE #3824）：语义是「此处没有侧栏，故横条全宽」。此前写作 `data-shell`，同一标记既被当作壳的**形态标签**、又被 `globals.css` 的 `[data-shell] [data-slot="sidebar-container"]` 侧栏让位规则当作**选中前缀**；但整屏页子树里没有 `Sidebar`（它只在 `AppShell` 渲染），Portal 类浮层默认落在 `document.body` 也不在这棵子树内，那条让位规则命中恒为 0，与本单一起删除。主窗口（`ShellTabs`）自 ISSUE #3807 起把标题行移进内容列、既不打 `data-shell` 也不需要 `data-chrome-layout`；浏览器 / dev 形态不渲染标题行，内容区照旧占满视口。
 */
export const ShellFullPage = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  const useTitleBar = useTitleBarTabsActive();
  return (
    <div
      className={cn("bg-canvas text-ink flex h-dvh flex-col overflow-hidden", className)}
      data-chrome-layout={useTitleBar ? CHROME_LAYOUT_FULL : undefined}
    >
      {useTitleBar ? <WindowTitleBar /> : null}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
    </div>
  );
};
