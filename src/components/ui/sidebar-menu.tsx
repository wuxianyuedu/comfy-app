"use client";

// 侧栏的**菜单件**（#6471 从 `sidebar.tsx` 拆出）：按钮（含展开 / 收起两档尺寸的变体）、
// 动作、徽标、骨架、二级菜单三件。

import * as React from "react";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "~/lib/utils";

/* `useIsMobile` 落 `components/ui/` 而不是官方的 `src/hooks/`：§12.5 明令顶层
 * 不建 `src/hooks/`，跨功能复用的 hook 与 `use-hotkey` / `use-scroll-follow` /
 * `use-wide-panel` 同处一室。`components.json` 里那条 `"hooks": "~/hooks"` 是
 * 模板残留，不构成先例。 */
/* ⌘/Ctrl+B 走 §16.2 的 P20 唯一出口，不用自己 `addEventListener`（见下方注释）。 */
import { Skeleton } from "~/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";

import { useSidebar } from "./sidebar-context";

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
export const sidebarMenuButtonVariants = cva(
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

export const SidebarMenuButton = ({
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
  } & VariantProps<typeof sidebarMenuButtonVariants>) => {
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
};

export const SidebarMenuAction = ({
  className,
  render,
  showOnHover = false,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    showOnHover?: boolean;
  }) => {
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
};

export const SidebarMenuBadge = ({ className, ...props }: React.ComponentProps<"div">) => {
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
};

export const SidebarMenuSkeleton = ({
  className,
  showIcon = false,
  ...props
}: React.ComponentProps<"div"> & {
  showIcon?: boolean;
}) => {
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
};

export const SidebarMenuSub = ({ className, ...props }: React.ComponentProps<"ul">) => {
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
};

export const SidebarMenuSubItem = ({ className, ...props }: React.ComponentProps<"li">) => {
  return (
    <li
      className={cn("group/menu-sub-item relative", className)}
      data-sidebar="menu-sub-item"
      data-slot="sidebar-menu-sub-item"
      {...props}
    />
  );
};

export const SidebarMenuSubButton = ({
  render,
  size = "md",
  isActive = false,
  className,
  ...props
}: useRender.ComponentProps<"a"> &
  React.ComponentProps<"a"> & {
    isActive?: boolean;
    size?: "sm" | "md";
  }) => {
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
};
