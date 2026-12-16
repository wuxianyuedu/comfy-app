"use client";

// 侧栏的**契约层**（#6471 从 `sidebar.tsx` 拆出）：cookie 键与宽度变量、开合态的形状，
// 以及 `useSidebar` 本身。Provider 与各呈现件都只认这一层。

import * as React from "react";

/* `useIsMobile` 落 `components/ui/` 而不是官方的 `src/hooks/`：§12.5 明令顶层
 * 不建 `src/hooks/`，跨功能复用的 hook 与 `use-hotkey` / `use-scroll-follow` /
 * `use-wide-panel` 同处一室。`components.json` 里那条 `"hooks": "~/hooks"` 是
 * 模板残留，不构成先例。 */
import { NAV_WIDTH_COLLAPSED_PX, NAV_WIDTH_EXPANDED_PX } from "~/lib/layout-budget";
/* ⌘/Ctrl+B 走 §16.2 的 P20 唯一出口，不用自己 `addEventListener`（见下方注释）。 */

/* 开合态存 cookie（不是 localStorage）：写侧已在，读侧在客户端用
 * `readCookieItem` + `useSyncExternalStore`（server snapshot 默认值、client
 * snapshot 读 cookie，水合后再采用，避免 mismatch）。**不要再**按旧注释去找
 * `(main)/layout.tsx` 的服务端读侧 —— 那条路由布局已不存在（ISSUE #6296）；
 * 工作区页在 `src/app/workspace`，`/` 又是它的 re-export，补 `(main)` layout
 * 也覆盖不到。 */
export const SIDEBAR_COOKIE_NAME = "sidebar_state";
/* 官方是 7 天 —— 对「记忆型偏好」太短（用户会觉得设置过一周自己变了）；
 * 与 `useWidePanel` 的加宽档（永久）语义对齐，取 1 年。 */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
/* 宽度从这里取，不在本文件写字面量：它们同时是「左轨何时该自动收起」那笔账的
   加数（唯一出处 `~/lib/layout-budget`，漂移由 `layout-budget.test.ts` 反算钉住）。 */
export const SIDEBAR_WIDTH = `${NAV_WIDTH_EXPANDED_PX}px`;
export const SIDEBAR_WIDTH_MOBILE = "18rem";
export const SIDEBAR_WIDTH_ICON = `${NAV_WIDTH_COLLAPSED_PX}px`;
export const SIDEBAR_KEYBOARD_SHORTCUT = "b";

export type SidebarContextProps = {
  /** 当前收起是不是「布局纪律替用户收的」，而不是用户自己点的。 */
  collapsedByAuto: boolean;
  isMobile: boolean;
  open: boolean;
  openMobile: boolean;
  setOpen: (open: boolean) => void;
  setOpenMobile: (open: boolean) => void;
  state: "expanded" | "collapsed";
  toggleSidebar: () => void;
};

export const SidebarContext = React.createContext<SidebarContextProps | null>(null);

export function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}
