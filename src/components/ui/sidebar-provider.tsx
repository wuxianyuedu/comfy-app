"use client";

// 侧栏的**开合态编排**（#6471 从 `sidebar.tsx` 拆出）：宽窄窗判据、会话表态、cookie
// 持久化、⌘/Ctrl+B 快捷键，以及 `data-narrow` 的可观测出口。

import * as React from "react";
import { readCookieItem, writeCookieItem } from "~/lib/browser-storage";
import { cn } from "~/lib/utils";

/* `useIsMobile` 落 `components/ui/` 而不是官方的 `src/hooks/`：§12.5 明令顶层
 * 不建 `src/hooks/`，跨功能复用的 hook 与 `use-hotkey` / `use-scroll-follow` /
 * `use-wide-panel` 同处一室。`components.json` 里那条 `"hooks": "~/hooks"` 是
 * 模板残留，不构成先例。 */
import { useIsMobile } from "~/components/ui/use-mobile";
import { useNarrowNavState } from "~/components/ui/use-narrow-nav";
import { resolveRailCollapsed, type RailChoice } from "~/lib/layout-budget";
/* ⌘/Ctrl+B 走 §16.2 的 P20 唯一出口，不用自己 `addEventListener`（见下方注释）。 */
import { useHotkey } from "~/components/ui/use-hotkey";

import {
  SIDEBAR_COOKIE_MAX_AGE,
  SIDEBAR_COOKIE_NAME,
  SIDEBAR_KEYBOARD_SHORTCUT,
  SIDEBAR_WIDTH,
  SIDEBAR_WIDTH_ICON,
  SidebarContext,
} from "./sidebar-context";
import type { SidebarContextProps } from "./sidebar-context";

export const SidebarProvider = ({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean | undefined;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}) => {
  const isMobile = useIsMobile();
  /* 窄窗判据与跨越次数（阈值那笔账在 ~/lib/layout-budget）。 */
  const { narrow, crossings } = useNarrowNavState();
  const [openMobile, setOpenMobile] = React.useState(false);

  /* 本次会话里的显式表态，连同「表态时的跨越次数」。窗口再跨越一次阈值即作废 ——
     于是生效态是纯推导，不需要在 effect 里清标记。 */
  const [choice, setChoice] = React.useState<RailChoice | null>(null);
  /* 内部态；两个 prop 同时给了就是受控（`openProp` 优先）。
     这一档是**用户偏好**（含 cookie 读出的那一档），不是屏面上生效的那一档。 */
  const [_open, _setOpen] = React.useState(defaultOpen);
  /* 客户端读 cookie：server snapshot 恒 null（首帧用 defaultOpen），水合后
     采用 cookie 里的偏好。不用 useState 初始化，否则服务端/客户端首帧不同会
     触发水合不一致（ISSUE #6296）。 */
  const persistedOpen = React.useSyncExternalStore(
    () => () => undefined,
    () => {
      const raw = readCookieItem(SIDEBAR_COOKIE_NAME);
      return raw === "true" ? true : raw === "false" ? false : null;
    },
    () => null,
  );
  /* 本次会话点过开关后以 `_open` 为准（cookie 写失败也不丢）；否则用 cookie。 */
  const preferredOpen = openProp ?? (choice === null ? (persistedOpen ?? _open) : _open);

  const collapsed = resolveRailCollapsed({
    narrow,
    crossings,
    choice,
    preferredOpen,
  });
  const open = !collapsed;
  const choiceInForce = choice?.atCrossing === crossings;
  /* 收起是纪律替用户做的，还是用户自己选的 —— 决定提示怎么说。
   * 宽窗 + 偏好 false 是**用户自己的**收起（cookie 读出来的），不能标成自动；
   * 窄窗仍归纪律（即使偏好也是收起，提醒语说「按窄窗让位」）。 */
  const collapsedByAuto = collapsed && !choiceInForce && (narrow || preferredOpen);

  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value;
      /* 记下「用户表态」与表态时的跨越次数：自动收起走的不是这条路，
         所以纪律不会把用户的偏好写脏（cookie 也只在这里写）。 */
      setChoice({ open: openState, atCrossing: crossings });
      if (setOpenProp) {
        setOpenProp(openState);
      } else {
        _setOpen(openState);
      }

      /* 记下这一档：下次启动由客户端 `readCookieItem` + `useSyncExternalStore`
       * 水合后采用（见文件顶部那段说明，ISSUE #6296）。 */
      writeCookieItem(SIDEBAR_COOKIE_NAME, String(openState), SIDEBAR_COOKIE_MAX_AGE);
    },
    [setOpenProp, open, crossings],
  );

  /* 开关侧栏。窄窗下官方形态是浮层，所以两档各有自己的开合态。 */
  const toggleSidebar = React.useCallback(() => {
    if (isMobile) {
      setOpenMobile((isOpen) => !isOpen);
    } else {
      setOpen((isOpen) => !isOpen);
    }
  }, [isMobile, setOpen, setOpenMobile]);

  /* ⌘/Ctrl+B 开关侧栏 —— 走 P20 的唯一出口 `useHotkey`。官方那段自己
   * `addEventListener` 的写法**不过滤输入焦点**：在输入框里按 ⌘B 会被
   * `preventDefault()` 抢走并开关侧栏；`useHotkey` 默认 `filterInput`。 */
  useHotkey({ key: SIDEBAR_KEYBOARD_SHORTCUT, mod: true }, toggleSidebar);

  /* 供 `data-state="expanded" | "collapsed"` 用 —— Tailwind 选择器据此取值。 */
  const state = open ? "expanded" : "collapsed";

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      collapsedByAuto,
      toggleSidebar,
    }),
    [state, open, setOpen, isMobile, openMobile, setOpenMobile, collapsedByAuto, toggleSidebar],
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        className={cn(
          "group/sidebar-wrapper has-data-[variant=inset]:bg-sidebar flex min-h-svh w-full",
          className,
        )}
        /* 客户端窄窗判据，**与 `data-state` 分开报**：E2E 判的是「左轨有没有真的让位」，
           而让位要经过「判据成立 → 生效态落盘」两步；只报一个，红了就分不清是判据没到
           （还在水合 / 没重读快照）还是判据到了而状态没跟着落（`resolveRailCollapsed` 断了）。
           它也是这份状态唯一的可观测出口。 */
        data-narrow={narrow ? "true" : "false"}
        data-narrow-crossings={crossings}
        data-slot="sidebar-wrapper"
        /* SAFETY: 类型断言已复核 */
        style={
          {
            "--sidebar-width": SIDEBAR_WIDTH,
            "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
            ...style,
          } as React.CSSProperties
        }
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  );
};
