"use client";

/* ── 侧栏常驻的「启动耗时」入口（ISSUE #5420）─────────────────────────────
 * 入口落点配成「侧边栏常驻」时显示整组；收在右上角菜单时整个不渲染（不给侧栏留
 * 一个空分组）。按钮与顶栏应用菜单里的那一项共用同一个 store 的 panelOpen ——
 * 两处入口点开的是同一份时间线面板。
 * 第③层视图（规范 17 §17.2）：只渲染 + 转发动作，面板本体由 TopBar 常驻挂载。
 */

import { Timer } from "lucide-react";

import { SidebarGroup, SidebarGroupContent, SidebarMenuButton } from "~/components/ui/sidebar";

import { useLaunchTimingsEntryHydrate } from "../logs/use-launch-timings-entry.ts";
import { useLaunchTimingsEntryStore } from "../logs/launch-timings-entry-store.ts";

export const SidebarLaunchTimingsButton = () => {
  useLaunchTimingsEntryHydrate();
  const placement = useLaunchTimingsEntryStore((s) => s.placement);
  const openPanel = useLaunchTimingsEntryStore((s) => s.openPanel);

  if (placement !== "sidebar") {
    return null;
  }

  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <SidebarMenuButton onClick={openPanel} tooltip="启动耗时">
          <Timer />
          <span>启动耗时</span>
        </SidebarMenuButton>
      </SidebarGroupContent>
    </SidebarGroup>
  );
};
