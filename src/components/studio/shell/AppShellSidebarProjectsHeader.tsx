"use client";

// 「项目」分组头行：打开「所有项目」视图 + 折叠面板开关。

import { ChevronRight } from "lucide-react";
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";

import { cn } from "~/lib/utils";
import { SidebarMenuButton } from "~/components/ui/sidebar";
import { PROJECTS_ENTRY, type WorkspaceView } from "../panels/NavItems";
import { SidebarRowClose } from "../panels/SidebarRowClose";
import type { ViewTab } from "../canvas/workspace-tabs";
import {
  COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
  OPEN_TAB_ACTIVE_SHADOW_CLASS,
  OPEN_TAB_GLYPH_CLASS,
} from "./sidebar-project-classes";

/** 「项目」分组头行：打开「所有项目」视图 + 折叠面板开关。 */
export const SidebarProjectsHeader = ({
  active,
  onCloseViewTab,
  onShowAllProjects,
  projectsPanelOpen,
  worksTab,
}: {
  active: WorkspaceView;
  onCloseViewTab?: ((key: string) => void) | undefined;
  onShowAllProjects: () => void;
  projectsPanelOpen: boolean;
  worksTab: ViewTab | undefined;
}) => {
  return (
    <div className="group/menu-item relative flex items-center gap-1">
      <CollapsiblePrimitive.Trigger
        aria-label={projectsPanelOpen ? "收起项目列表" : "展开项目列表"}
        className={cn(
          "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md",
          "text-ink-muted hover:text-ink",
          /* 图标轨上折叠控制隐藏（见上）：这一档只剩「打开视图」一个动作。 */
          "group-data-[collapsible=icon]:hidden",
        )}
        data-slot="projects-group-toggle"
      >
        <ChevronRight
          aria-hidden
          className={cn("size-4 transition-transform", projectsPanelOpen && "rotate-90")}
        />
      </CollapsiblePrimitive.Trigger>
      <SidebarMenuButton
        className={cn(
          /* 关闭按钮悬停时行背景也带上悬停色（同全局导航项的组悬停接法）。 */
          "group-hover/menu-item:bg-sidebar-accent group-hover/menu-item:text-sidebar-accent-foreground",
          /* 折叠态打开项放开 overflow，让悬浮拉宽的胶片不被裁。 */
          worksTab !== undefined && "group-data-[collapsible=icon]:overflow-visible",
          /* 打开态项折叠档只留胶片框，撤外层框 + 左竖线。 */
          worksTab !== undefined && COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
        )}
        isActive={active === PROJECTS_ENTRY.id}
        onClick={onShowAllProjects}
        size="sm"
        tooltip={PROJECTS_ENTRY.label}
      >
        {worksTab ? (
          <span
            className={cn(
              OPEN_TAB_GLYPH_CLASS,
              active === PROJECTS_ENTRY.id && OPEN_TAB_ACTIVE_SHADOW_CLASS,
            )}
            data-active={active === PROJECTS_ENTRY.id ? "" : undefined}
            data-open-state="true"
          >
            {PROJECTS_ENTRY.icon}
          </span>
        ) : (
          PROJECTS_ENTRY.icon
        )}
        <span className="group-data-[collapsible=icon]:sr-only">{PROJECTS_ENTRY.label}</span>
      </SidebarMenuButton>
      {worksTab ? (
        <SidebarRowClose
          label={PROJECTS_ENTRY.label}
          onClose={() => {
            onCloseViewTab?.(worksTab.key);
          }}
        />
      ) : null}
    </div>
  );
};
