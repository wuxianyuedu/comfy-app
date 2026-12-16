"use client";

// 侧栏的**框架件**（#6471 从 `sidebar.tsx` 拆出）：侧栏本体（三种 `variant` × 三种
// `collapsible`）、开关按钮、拖拽轨道、内嵌主区，以及头 / 尾 / 分隔 / 输入四件。

import * as React from "react";
import { cn } from "~/lib/utils";

/* `useIsMobile` 落 `components/ui/` 而不是官方的 `src/hooks/`：§12.5 明令顶层
 * 不建 `src/hooks/`，跨功能复用的 hook 与 `use-hotkey` / `use-scroll-follow` /
 * `use-wide-panel` 同处一室。`components.json` 里那条 `"hooks": "~/hooks"` 是
 * 模板残留，不构成先例。 */
import { Hint } from "~/components/ui/hint";
import { NAV_AUTO_COLLAPSE_MAX_PX } from "~/lib/layout-budget";
/* ⌘/Ctrl+B 走 §16.2 的 P20 唯一出口，不用自己 `addEventListener`（见下方注释）。 */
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
import { PanelLeftIcon } from "lucide-react";

import { SIDEBAR_WIDTH_MOBILE, useSidebar } from "./sidebar-context";

export const Sidebar = ({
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
}) => {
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
};

export const SidebarTrigger = ({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button>) => {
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
};

export const SidebarRail = ({ className, ...props }: React.ComponentProps<"button">) => {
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
};

export const SidebarInset = ({ className, ...props }: React.ComponentProps<"main">) => {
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
};

export const SidebarInput = ({ className, ...props }: React.ComponentProps<typeof Input>) => {
  return (
    <Input
      className={cn("bg-background h-8 w-full shadow-none", className)}
      data-sidebar="input"
      data-slot="sidebar-input"
      {...props}
    />
  );
};

export const SidebarHeader = ({ className, ...props }: React.ComponentProps<"div">) => {
  return (
    <div
      className={cn("flex flex-col gap-2 p-2", className)}
      data-sidebar="header"
      data-slot="sidebar-header"
      {...props}
    />
  );
};

export const SidebarFooter = ({ className, ...props }: React.ComponentProps<"div">) => {
  return (
    <div
      className={cn("flex flex-col gap-2 p-2", className)}
      data-sidebar="footer"
      data-slot="sidebar-footer"
      {...props}
    />
  );
};

export const SidebarSeparator = ({
  className,
  ...props
}: React.ComponentProps<typeof Separator>) => {
  return (
    <Separator
      className={cn("bg-sidebar-border mx-2 w-auto", className)}
      data-sidebar="separator"
      data-slot="sidebar-separator"
      {...props}
    />
  );
};
