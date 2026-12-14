"use client";

import * as React from "react";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { readCookieItem, writeCookieItem } from "~/lib/browser-storage";
import { cn } from "~/lib/utils";

/* `useIsMobile` 落 `components/ui/` 而不是官方的 `src/hooks/`：§12.5 明令顶层
 * 不建 `src/hooks/`，跨功能复用的 hook 与 `use-hotkey` / `use-scroll-follow` /
 * `use-wide-panel` 同处一室。`components.json` 里那条 `"hooks": "~/hooks"` 是
 * 模板残留，不构成先例。 */
import { useIsMobile } from "~/components/ui/use-mobile";
import { Hint } from "~/components/ui/hint";
import { useNarrowNavState } from "~/components/ui/use-narrow-nav";
import {
  NAV_AUTO_COLLAPSE_MAX_PX,
  NAV_WIDTH_COLLAPSED_PX,
  NAV_WIDTH_EXPANDED_PX,
  resolveRailCollapsed,
  type RailChoice,
} from "~/lib/layout-budget";
/* ⌘/Ctrl+B 走 §16.2 的 P20 唯一出口，不用自己 `addEventListener`（见下方注释）。 */
import { useHotkey } from "~/components/ui/use-hotkey";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Separator } from "~/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { Skeleton } from "~/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import { PanelLeftIcon } from "lucide-react";

/* 开合态存 cookie（不是 localStorage）：写侧已在，读侧在客户端用
 * `readCookieItem` + `useSyncExternalStore`（server snapshot 默认值、client
 * snapshot 读 cookie，水合后再采用，避免 mismatch）。**不要再**按旧注释去找
 * `(main)/layout.tsx` 的服务端读侧 —— 那条路由布局已不存在（ISSUE #6296）；
 * 工作区页在 `src/app/workspace`，`/` 又是它的 re-export，补 `(main)` layout
 * 也覆盖不到。 */
const SIDEBAR_COOKIE_NAME = "sidebar_state";
/* 官方是 7 天 —— 对「记忆型偏好」太短（用户会觉得设置过一周自己变了）；
 * 与 `useWidePanel` 的加宽档（永久）语义对齐，取 1 年。 */
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
/* 宽度从这里取，不在本文件写字面量：它们同时是「左轨何时该自动收起」那笔账的
   加数（唯一出处 `~/lib/layout-budget`，漂移由 `layout-budget.test.ts` 反算钉住）。 */
const SIDEBAR_WIDTH = `${NAV_WIDTH_EXPANDED_PX}px`;
const SIDEBAR_WIDTH_MOBILE = "18rem";
const SIDEBAR_WIDTH_ICON = `${NAV_WIDTH_COLLAPSED_PX}px`;
const SIDEBAR_KEYBOARD_SHORTCUT = "b";

type SidebarContextProps = {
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

const SidebarContext = React.createContext<SidebarContextProps | null>(null);

function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}

function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}) {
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
}

function Sidebar({
  side = "left",
  variant = "sidebar",
  collapsible = "offcanvas",
  className,
  children,
  dir,
  ...props
}: React.ComponentProps<"div"> & {
  collapsible?: "offcanvas" | "icon" | "none";
  side?: "left" | "right";
  variant?: "sidebar" | "floating" | "inset";
}) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar();

  if (collapsible === "none") {
    return (
      <div
        className={cn(
          "bg-sidebar text-sidebar-foreground flex h-full w-(--sidebar-width) flex-col",
          className,
        )}
        data-slot="sidebar"
        {...props}
      >
        {children}
      </div>
    );
  }

  if (isMobile) {
    const mobileStyle: React.CSSProperties & { "--sidebar-width": string } = {
      "--sidebar-width": SIDEBAR_WIDTH_MOBILE,
    };
    return (
      <Sheet onOpenChange={setOpenMobile} open={openMobile} {...props}>
        <SheetContent
          className="bg-sidebar text-sidebar-foreground w-(--sidebar-width) p-0 [&>button]:hidden"
          data-mobile="true"
          data-sidebar="sidebar"
          data-slot="sidebar"
          dir={dir}
          side={side}
          style={mobileStyle}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Sidebar</SheetTitle>
            <SheetDescription>Displays the mobile sidebar.</SheetDescription>
          </SheetHeader>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <div
      className="group peer text-sidebar-foreground hidden md:block"
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-side={side}
      data-slot="sidebar"
      data-state={state}
      data-variant={variant}
    >
      {/* 桌面形态下撑开侧栏与内容之间那条缝（窄窗走浮层，不需要它）。 */}
      <div
        className={cn(
          "relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear",
          "group-data-[collapsible=offcanvas]:w-0",
          "group-data-[side=right]:rotate-180",
          variant === "floating" || variant === "inset"
            ? "group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]"
            : "group-data-[collapsible=icon]:w-(--sidebar-width-icon)",
        )}
        data-slot="sidebar-gap"
      />
      <div
        /* `group/menu-column`（**不是** `group/menu-item`，ISSUE #6392）：图标轨的关闭钮
         * （`studio/SidebarRowClose`）与 rail 挂在「指针在这一列里」上，而**行级**反馈
         * （悬停背景 / 文字高亮 / 折叠档胶片拉宽）挂在每行 li 自己的 `group/menu-item`
         * 上（见 `SidebarMenuItem`）。Tailwind 命名组变体是「任一同名祖先命中即成立」，
         * 容器这一级若与行**同名**，指针落在列里任何位置都会让整列一起亮（#6282 当初
         * 就是这么把 #4812 断掉的串色链条接回来的）。所以列级另起一个组名。 */
        className={cn(
          "group/menu-column fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:-left-(--sidebar-width) data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:-right-(--sidebar-width) md:flex",
          /* floating / inset 变体的内边距在这里调：两种形态都要给图标档留位。 */
          variant === "floating" || variant === "inset"
            ? "p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]"
            : "group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l",
          className,
        )}
        data-side={side}
        data-slot="sidebar-container"
        {...props}
      >
        <div
          className="bg-sidebar group-data-[variant=floating]:ring-sidebar-border flex size-full flex-col group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:shadow-sm group-data-[variant=floating]:ring-1"
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function SidebarTrigger({ className, onClick, ...props }: React.ComponentProps<typeof Button>) {
  const { toggleSidebar, collapsedByAuto } = useSidebar();

  /* 文案必须区分自动与手动：不分的话用户会以为是自己点坏了 —— 这是设计评审当时
     点出的问题。自动态还要给出「为什么收」与「怎么不再自动收」：只有阈值数字能
     解释这条规则，光说「已自动收起」等于没说。 */
  const hintLabel = collapsedByAuto
    ? `展开导航（自动：窗口窄于 ${String(NAV_AUTO_COLLAPSE_MAX_PX + 1)}px 时先让位给内容区；点一下即在本窗口宽度下记住你的选择）`
    : "显示或隐藏导航（⌘/Ctrl+B）";

  return (
    <Hint label={hintLabel}>
      <Button
        className={cn(className)}
        data-sidebar="trigger"
        data-slot="sidebar-trigger"
        onClick={(event) => {
          onClick?.(event);
          toggleSidebar();
        }}
        size="icon-sm"
        variant="ghost"
        {...props}
      >
        <PanelLeftIcon data-icon="inline-start" />
        <span className="sr-only">Toggle Sidebar</span>
      </Button>
    </Hint>
  );
}

function SidebarRail({ className, ...props }: React.ComponentProps<"button">) {
  const { toggleSidebar } = useSidebar();

  return (
    <Hint label="Toggle Sidebar">
      <button
        aria-label="Toggle Sidebar"
        className={cn(
          "hover:after:bg-sidebar-border absolute inset-y-0 z-20 hidden w-6 transition-all ease-linear group-data-[side=left]:-right-6 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:inset-s-1/2 after:w-0.5 sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2",

          /* 图标轨上让位给折叠轨的关闭钮（ISSUE #6282）—— 两条一起才成立：
           * ①**层级**：rail 是 `z-20`，覆盖「侧栏容器右缘 → 右侧 16px」这条带；
           *   折叠轨的 ✕ 落在按钮右缘外 0~24px（x 39~63），两者重叠的那 16px 里
           *   rail 在上层，看着有 ✕ 却点不到；
           * ②**悬停组**：✕ 的浮现判据是行自身的 `group-hover/menu-item`（行 = 一个
           *   menu-item），而 rail 是容器的最后一个孩子、**不在任何 menu-item 里**
           *   —— 指针一离开行、落到这条带上，行就失去悬停，✕ 在指针下消失，
           *   用户看到的是「气泡亮着、✕ 不见了」。
           * 所以这一档 rail（a）收到侧栏容器（z-base）之后，（b）把自己挂到**列级**组
           * `menu-column`（组名由容器那一级提供，见上方 `group/menu-column`）——
           * 不能借用行级组名，否则整列的行内反馈会跟着串色（ISSUE #6392）。 */
          "group-data-[collapsible=icon]:z-0",
          "group-data-[collapsible=icon]:group-hover/menu-column:opacity-100",
          "in-data-[side=left]:cursor-w-resize in-data-[side=right]:cursor-e-resize",
          "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
          "hover:group-data-[collapsible=offcanvas]:bg-sidebar group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full",
          "[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
          "[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
          className,
        )}
        data-sidebar="rail"
        data-slot="sidebar-rail"
        onClick={toggleSidebar}
        tabIndex={-1}
        {...props}
        type="button"
      />
    </Hint>
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main
      className={cn(
        "bg-background relative flex w-full flex-1 flex-col md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
        className,
      )}
      data-slot="sidebar-inset"
      {...props}
    />
  );
}

function SidebarInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  return (
    <Input
      className={cn("bg-background h-8 w-full shadow-none", className)}
      data-sidebar="input"
      data-slot="sidebar-input"
      {...props}
    />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-col gap-2 p-2", className)}
      data-sidebar="header"
      data-slot="sidebar-header"
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-col gap-2 p-2", className)}
      data-sidebar="footer"
      data-slot="sidebar-footer"
      {...props}
    />
  );
}

function SidebarSeparator({ className, ...props }: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      className={cn("bg-sidebar-border mx-2 w-auto", className)}
      data-sidebar="separator"
      data-slot="sidebar-separator"
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        /* 图标档 `overflow-hidden` 会把轨外的元素整块裁掉（含命中测试）。折叠轨的
         * 关闭钮落在按钮右缘外 0~24px（`SidebarRowClose` 的 `right-0
         * translate-x-full`）—— 裁掉之后「看着在、点不到」，这就是 ISSUE #6282 的
         * 用户现场（实测命中区只剩轨内那 8px，其余被 `SidebarRail` 与容器接走）。
         * 所以要在轨外放东西的调用点显式写 `data-rail-overflow="visible"`
         * （`AppShell` 那两处有折叠轨关闭钮的分组）：这一档不再裁，别的调用点
         * 保持原样 —— 判据收在容器上，不给每个分组抄一遍。 */
        "scrollbar-none flex min-h-0 flex-1 flex-col gap-0 overflow-auto group-data-[collapsible=icon]:overflow-hidden data-[rail-overflow=visible]:group-data-[collapsible=icon]:overflow-visible",
        className,
      )}
      data-sidebar="content"
      data-slot="sidebar-content"
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("relative flex w-full min-w-0 flex-col p-2", className)}
      data-sidebar="group"
      data-slot="sidebar-group"
      {...props}
    />
  );
}

function SidebarGroupLabel({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div"> & React.ComponentProps<"div">) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          "flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70 ring-sidebar-ring outline-hidden transition-[margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0 focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-group-label",
      sidebar: "group-label",
    },
  });
}

function SidebarGroupAction({
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & React.ComponentProps<"button">) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "absolute top-3.5 right-3 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-group-action",
      sidebar: "group-action",
    },
  });
}

function SidebarGroupContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("w-full text-sm", className)}
      data-sidebar="group-content"
      data-slot="sidebar-group-content"
      {...props}
    />
  );
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      className={cn("flex w-full min-w-0 flex-col gap-0", className)}
      data-sidebar="menu"
      data-slot="sidebar-menu"
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      className={cn("group/menu-item relative", className)}
      data-sidebar="menu-item"
      data-slot="sidebar-menu-item"
      {...props}
    />
  );
}

/* 导航项三态：静止 / 悬停 / 选中。ISSUE #1291：此前两者共用 `--sidebar-accent`（深色下与
 * 侧栏底仅 1.04:1），选中只剩 `font-medium` 在扛。现两级底色各一 token；选中态用 `before:`
 * 补品牌色指示条（形状通道与色彩正交，WCAG 1.4.1），取 `bg-primary-strong` 而非 `bg-primary`
 * （后者压在选中底色仅 2.73:1 / 2.32:1，低于 3:1）。指示条留按钮内左侧、不可外移 ——
 * `SidebarContent` 图标档带 `overflow-hidden` 会被裁掉；用伪元素是为免每个调用点都带子元素。
 *
 * 选中态那一层底（ISSUE #5405 第三轮 / #5454）：原先铺 `--sidebar-selected`（中性表面阶梯的
 * 一档），用户的反馈是「选中别整块染底」。现在底**不铺**，改用一圈紫色选中框
 * （`--color-selection-edge` 的内阴影）+ 既有那枚品牌指示条 —— 两件事都只回答「当前在哪一项」，
 * 不再与「这块区域的底色」混在一起。悬停照旧铺 `--sidebar-accent`：指针落在选中项上时
 * 底色回到悬停档，框仍在（`not-hover:` 只让位给**更淡**的那一档，不撤框）。
 *
 * 图标档（`collapsible=icon`）：这一档按钮是 32px 方形。#6282 起「当前在哪一项」与
 * 「这一页开着」各只留一个形状线索 —— 有打开态胶片（studio/AppShell 的
 * `OPEN_TAB_GLYPH_CLASS`）的项，`AppShell` 在这一档撤掉按钮外框与左缘 `::before` 竖线，
 * 只留随胶片居中/悬停右扩的那圈框；没有胶片的项仍由这里的 `data-active` 框 + 竖线承担。
 * 因此本处不再需要 `#5649` 的 `before:z-10`（竖线已在该档淡出）；指示条也不外移
 * （外移会被 `SidebarContent` 图标档的 `overflow-hidden` 裁掉）。
 * 外层 transition 补 `box-shadow`：展开/收起时框的变化与胶片那一档 150ms 过渡对齐。 */
const sidebarMenuButtonVariants = cva(
  "peer/menu-button group/menu-button relative flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm ring-sidebar-ring outline-hidden transition-[width,height,padding,background-color,color,box-shadow] group-has-data-[sidebar=menu-action]/menu-item:pr-8 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-open:hover:bg-sidebar-accent data-open:hover:text-sidebar-accent-foreground data-active:bg-transparent data-active:text-ink data-active:font-medium data-active:shadow-[inset_0_0_0_1px_var(--color-selection-edge)] before:absolute before:top-1/2 before:left-0 before:h-4 before:w-0.5 before:-translate-y-1/2 before:rounded-full before:bg-primary-strong before:opacity-0 before:transition-opacity data-active:before:opacity-100 [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate",
  {
    variants: {
      variant: {
        default: "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        outline:
          "bg-background shadow-[0_0_0_1px_var(--sidebar-border)] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:shadow-[0_0_0_1px_var(--sidebar-accent)]",
      },
      size: {
        default: "h-8 text-sm",
        sm: "h-7 text-xs",
        lg: "h-12 text-sm group-data-[collapsible=icon]:p-0!",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

/* 折叠轨上气泡与按钮右缘的距离（px）：按钮 32px 方形、关闭钮是贴右缘居中
 * 的 24px 方块（`SidebarRowClose` 的 `right-0 translate-x-full`，右缘落在按钮
 * 右缘 +24px）。气泡从这里起 —— 直接让到关闭钮右缘之外，两者不再抢同一块地方：
 * 指针要落到关闭钮上，气泡就不该在它上面。 */
const SIDEBAR_TOOLTIP_SIDE_OFFSET = 26;

function SidebarMenuButton({
  render,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    isActive?: boolean;
    tooltip?: string | React.ComponentProps<typeof TooltipContent>;
  } & VariantProps<typeof sidebarMenuButtonVariants>) {
  const { isMobile, state } = useSidebar();
  const hasTooltip = Boolean(tooltip);
  const comp = useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(sidebarMenuButtonVariants({ variant, size }), className),
      },
      props,
    ),
    render: hasTooltip ? <TooltipTrigger render={render} /> : render,
    state: {
      slot: "sidebar-menu-button",
      sidebar: "menu-button",
      size,
      active: isActive,
    },
  });

  if (!hasTooltip) {
    return comp;
  }

  /* `tooltip` 是入参，不改它：字符串形态先落到局部常量，后面只读这一份。 */
  const tooltipNode = typeof tooltip === "string" ? { children: tooltip } : tooltip;

  return (
    <Tooltip>
      {comp}
      <TooltipContent
        align="center"
        /* #5059：折叠轨的打开态会把关闭钮收进拉宽后的胶片（右缘 48px）。
         * 气泡起点从默认 4px 推远，避开关闭钮；样式也收成中性描边 + 更柔的投影
         * 与大一点的圆角/内边距，不再用抢眼的品牌色描边（两态都成）。
         * #6282：10px 只挪开了气泡的**起点**，气泡本身仍从按钮右缘 40px 起、
         * 盖住关闭钮那 24px 方块的左半（实测命中区被吃成只剩 6px，悬停时
         * 「先冒出气泡、关闭钮不出现」）——气泡整块让到关闭钮之外，见下。 */
        className="border-border/60 rounded-lg px-3 py-2 shadow-lg"
        hidden={state !== "collapsed" || isMobile}
        side="right"
        sideOffset={SIDEBAR_TOOLTIP_SIDE_OFFSET}
        {...tooltipNode}
      />
    </Tooltip>
  );
}

function SidebarMenuAction({
  className,
  render,
  showOnHover = false,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    showOnHover?: boolean;
  }) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "absolute top-1.5 right-1 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1 after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          showOnHover &&
            "group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 peer-data-active/menu-button:text-sidebar-accent-foreground aria-expanded:opacity-100 md:opacity-0",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-menu-action",
      sidebar: "menu-action",
    },
  });
}

function SidebarMenuBadge({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "text-sidebar-foreground peer-hover/menu-button:text-sidebar-accent-foreground peer-data-active/menu-button:text-sidebar-accent-foreground pointer-events-none absolute right-1 flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-xs font-medium tabular-nums select-none group-data-[collapsible=icon]:hidden peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1",
        className,
      )}
      data-sidebar="menu-badge"
      data-slot="sidebar-menu-badge"
      {...props}
    />
  );
}

function SidebarMenuSkeleton({
  className,
  showIcon = false,
  ...props
}: React.ComponentProps<"div"> & {
  showIcon?: boolean;
}) {
  /* 骨架条宽度随机取 50%~90%：等宽会让多行看起来像真内容。 */
  const [width] = React.useState(() => {
    return `${Math.floor(Math.random() * 40) + 50}%`;
  });
  const skeletonStyle: React.CSSProperties & { "--skeleton-width": string } = {
    "--skeleton-width": width,
  };

  return (
    <div
      className={cn("flex h-8 items-center gap-2 rounded-md px-2", className)}
      data-sidebar="menu-skeleton"
      data-slot="sidebar-menu-skeleton"
      {...props}
    >
      {showIcon && <Skeleton className="size-4 rounded-md" data-sidebar="menu-skeleton-icon" />}
      <Skeleton
        className="h-4 max-w-(--skeleton-width) flex-1"
        data-sidebar="menu-skeleton-text"
        style={skeletonStyle}
      />
    </div>
  );
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        "border-sidebar-border mx-3.5 flex min-w-0 translate-x-px flex-col gap-1 border-l px-2.5 py-0.5 group-data-[collapsible=icon]:hidden",
        className,
      )}
      data-sidebar="menu-sub"
      data-slot="sidebar-menu-sub"
      {...props}
    />
  );
}

function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      className={cn("group/menu-sub-item relative", className)}
      data-sidebar="menu-sub-item"
      data-slot="sidebar-menu-sub-item"
      {...props}
    />
  );
}

function SidebarMenuSubButton({
  render,
  size = "md",
  isActive = false,
  className,
  ...props
}: useRender.ComponentProps<"a"> &
  React.ComponentProps<"a"> & {
    isActive?: boolean;
    size?: "sm" | "md";
  }) {
  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(
      {
        className: cn(
          "relative flex h-7 min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 text-sidebar-foreground ring-sidebar-ring outline-hidden group-data-[collapsible=icon]:hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[size=md]:text-sm data-[size=sm]:text-xs data-active:bg-transparent data-active:text-ink data-active:font-medium data-active:shadow-[inset_0_0_0_1px_var(--color-selection-edge)] [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-menu-sub-button",
      sidebar: "menu-sub-button",
      size,
      active: isActive,
    },
  });
}

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
};
