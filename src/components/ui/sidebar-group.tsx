"use client";

// 侧栏的**分组与列表骨架**（#6471 从 `sidebar.tsx` 拆出）：内容区 / 分组 / 分组标题与
// 动作 / 菜单容器 / 菜单项。

import * as React from "react";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "~/lib/utils";

/* `useIsMobile` 落 `components/ui/` 而不是官方的 `src/hooks/`：§12.5 明令顶层
 * 不建 `src/hooks/`，跨功能复用的 hook 与 `use-hotkey` / `use-scroll-follow` /
 * `use-wide-panel` 同处一室。`components.json` 里那条 `"hooks": "~/hooks"` 是
 * 模板残留，不构成先例。 */
/* ⌘/Ctrl+B 走 §16.2 的 P20 唯一出口，不用自己 `addEventListener`（见下方注释）。 */

export const SidebarContent = ({ className, ...props }: React.ComponentProps<"div">) => {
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
};

export const SidebarGroup = ({ className, ...props }: React.ComponentProps<"div">) => {
  return (
    <div
      className={cn("relative flex w-full min-w-0 flex-col p-2", className)}
      data-sidebar="group"
      data-slot="sidebar-group"
      {...props}
    />
  );
};

export const SidebarGroupLabel = ({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div"> & React.ComponentProps<"div">) => {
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
};

export const SidebarGroupAction = ({
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & React.ComponentProps<"button">) => {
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
};

export const SidebarGroupContent = ({ className, ...props }: React.ComponentProps<"div">) => {
  return (
    <div
      className={cn("w-full text-sm", className)}
      data-sidebar="group-content"
      data-slot="sidebar-group-content"
      {...props}
    />
  );
};

export const SidebarMenu = ({ className, ...props }: React.ComponentProps<"ul">) => {
  return (
    <ul
      className={cn("flex w-full min-w-0 flex-col gap-0", className)}
      data-sidebar="menu"
      data-slot="sidebar-menu"
      {...props}
    />
  );
};

export const SidebarMenuItem = ({ className, ...props }: React.ComponentProps<"li">) => {
  return (
    <li
      className={cn("group/menu-item relative", className)}
      data-sidebar="menu-item"
      data-slot="sidebar-menu-item"
      {...props}
    />
  );
};
