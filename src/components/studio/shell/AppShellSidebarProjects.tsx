"use client";

// 侧栏底部「项目」分组（#6444 从 `AppShell.tsx` 拆出）：打开态胶片的三段 class、
// 分组条目形状，以及入口行折叠面板 + 项目行（打开态 / 关页签 / 右键菜单 / 改名 / 删除）。
// 菜单与对话框走 Portal，DOM 位置不影响呈现，所以整组连同它自己的状态一起搬出来。

import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";

import { RenameProjectDialog } from "../panels/RenameProjectDialog";
import { AppShellSidebarProjectDeleteDialog } from "./AppShellSidebarProjectDeleteDialog";
import { SidebarProjectsContextMenu } from "./AppShellSidebarProjectsMenu";
import { SidebarProjectsHeader } from "./AppShellSidebarProjectsHeader";
import {
  COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
  OPEN_TAB_ACTIVE_SHADOW_CLASS,
  OPEN_TAB_GLYPH_CLASS,
} from "./sidebar-project-classes";
import { CanvasGlyph } from "~/components/ui/canvas-glyph";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "~/components/ui/sidebar";

import { PROJECTS_ENTRY, type WorkspaceView } from "../panels/NavItems";
import { SidebarRowClose } from "../panels/SidebarRowClose";
import { isTabClosable, type ViewTab } from "../canvas/workspace-tabs";

export {
  COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
  OPEN_TAB_ACTIVE_SHADOW_CLASS,
  OPEN_TAB_GLYPH_CLASS,
} from "./sidebar-project-classes";

/** 侧栏底部「项目」分组里列出的一条项目（只需 id + 展示名）。 */
export type SidebarProject = {
  id: string;
  name: string;
};

/** 单个项目行：打开、打开态胶片、悬停关闭页签、右键菜单。 */
const SidebarProjectRow = ({
  activeProjectId,
  insideProject,
  onCloseViewTab,
  onContextMenu,
  onOpenProject,
  openProjectTabs,
  project,
}: {
  activeProjectId: string | null;
  insideProject: boolean;
  onCloseViewTab?: ((key: string) => void) | undefined;
  onContextMenu: (project: SidebarProject, x: number, y: number) => void;
  onOpenProject: (id: string) => void;
  openProjectTabs: Array<ViewTab>;
  project: SidebarProject;
}) => {
  return (
    <SidebarMenuItem className="group/row" key={project.id}>
      <SidebarMenuButton
        className={cn(
          "group-hover/row:bg-sidebar-accent group-hover/row:text-sidebar-accent-foreground",
          /* 与全局导航项同款 —— 折叠态打开项放开 overflow，
     让悬浮拉宽的胶片不被裁；名称显式隐藏不漏出轨外。 */
          openProjectTabs.length > 0 && "group-data-[collapsible=icon]:overflow-visible",
          /* 打开态项折叠档只留胶片框，撤外层框 + 左竖线。 */
          openProjectTabs.length > 0 && COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
        )}
        isActive={insideProject && project.id === activeProjectId}
        onClick={() => {
          onOpenProject(project.id);
        }}
        onContextMenu={(event) => {
          /* 右键 = 项目菜单（编辑名称，ISSUE ）：
     preventDefault 让全局兜底菜单（AppContextMenu）让位。 */
          event.preventDefault();
          onContextMenu(project, event.clientX, event.clientY);
        }}
        size="sm"
        tooltip={project.name}
      >
        {/* 缩略图标：展开态与缩略态都要有，否则收起后
  按钮里只剩一个空格子（名称被 `truncate` 掉）。 */}
        {openProjectTabs.length > 0 ? (
          /* 打开态（与上方导航项同款）：图标落进品牌色浅底胶片，
     读起来是「这个项目的界面开着」。 */
          <span
            className={cn(
              OPEN_TAB_GLYPH_CLASS,
              /* 项目行的选中框也移到胶片上（与全局导航项同款），撤掉原先的 `shadow-none` —— 外层框已由上一行在折叠档取消。 */
              insideProject && project.id === activeProjectId && OPEN_TAB_ACTIVE_SHADOW_CLASS,
            )}
            /* 同为按钮不转发的选中态：在胶片上按同一条件显式标一遍。 */
            data-active={insideProject && project.id === activeProjectId ? "" : undefined}
            data-open-state="true"
          >
            <CanvasGlyph size={16} />
          </span>
        ) : (
          <CanvasGlyph size={16} />
        )}
        <span className="group-data-[collapsible=icon]:sr-only">{project.name}</span>
      </SidebarMenuButton>
      <Button
        aria-label={`项目操作：${project.name}`}
        className={cn(
          "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground absolute top-1/2 z-base -translate-y-1/2 opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:opacity-100",
          openProjectTabs.length > 0 ? "right-8" : "right-2",
        )}
        data-sidebar="menu-action"
        onClick={(event) => {
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          onContextMenu(project, rect.left, rect.bottom);
        }}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <MoreHorizontal data-icon="inline-start" size={12} />
      </Button>
      {openProjectTabs.length > 0 ? (
        /* 关闭按钮（悬停浮现）：关掉这个项目开着的**全部**页签
   —— 侧栏这一行表达的是「项目界面」这个整体，不是其中
   某一页；逐页关走项目内页签自己的出口。悬停组用行级
   `row`（ISSUE ：不吃外层「项目」行的悬停）。 */
        <SidebarRowClose
          group="row"
          label={project.name}
          onClose={() => {
            for (const tab of openProjectTabs) {
              onCloseViewTab?.(tab.key);
            }
          }}
        />
      ) : null}
    </SidebarMenuItem>
  );
};

/** 侧栏底部「项目」分组（从 `AppShell` 拆出 —— §12.13： 的右键菜单把
 *  `AppShell` 函数顶过 400 行闸）：入口行的折叠面板 + 项目行（打开态 / 关页签 /
 *  右键菜单）。新建项目的入口只留在「所有项目」屏与首页（ISSUE #6390：侧栏那条
 *  与项目界面上的入口重复）。右键菜单与改名对话框的状态只在本组消费，
 *  随组件一起搬；菜单与对话框走 Portal，DOM 位置不影响呈现。 */
export const SidebarProjectsGroup = ({
  /** 当前视图（WorkspaceView）：头行的选中态 / 打开态判据读它（ISSUE #6232）。 */
  active,
  activeProjectId,
  insideProject,
  onCloseViewTab,
  onDeleteProject,
  onOpenProject,
  onShowAllProjects,
  projects,
  projectsInfo,
  viewTabs,
}: {
  active: WorkspaceView;
  activeProjectId: string | null;
  insideProject: boolean;
  onCloseViewTab?: (key: string) => void;
  /** 删除项目（上层负责：本地+服务端一并删、关该项目页签、刷新活跃项目），
   *  与项目页左列表的删除入口同一条链路。 */
  // oxlint-disable-next-line typescript/no-invalid-void-type -- 兼容同步上层回调与异步删除结果
  onDeleteProject?: (id: string) => Promise<boolean> | void;
  onOpenProject: (id: string) => void;
  onShowAllProjects: () => void;
  projects: Array<SidebarProject>;
  projectsInfo?:
    | {
        loading: boolean;
        onRetry: () => void;
        serverOk: boolean;
        total: number;
      }
    | undefined;
  viewTabs?: Array<ViewTab>;
}) => {
  const info = projectsInfo ?? {
    loading: false,
    onRetry: () => undefined,
    serverOk: true,
    total: projects.length,
  };
  /* 头行 chevron 的受控开合（ISSUE #6232）：面板缺省展开（与旧 Disclosure 的
   * defaultOpen 同口径）；标签位的「打开视图」不受面板开合影响，两件事正交。 */
  const [projectsPanelOpen, setProjectsPanelOpen] = useState(true);
  /* 「所有项目」视图的页签开着哪一张（头行打开态与 ✕ 的判据，与全局导航项同款）。 */
  const worksTab = viewTabs?.find((tab) => tab.view === PROJECTS_ENTRY.id && isTabClosable(tab));
  /* 「项目」行的右键菜单（ISSUE ）：开在右键那个点上（与画布菜单
     CanvasContextMenu 同一手法 —— 受控 DropdownMenu + 零尺寸 fixed 锚点），
     全局兜底 AppContextMenu 靠 `defaultPrevented` 让位。目前有「编辑名称」
     与「删除项目」两项；两个对话框各自单独一个状态（菜单关了才开，互不嵌套）。 */
  const [contextTarget, setContextTarget] = useState<{
    project: SidebarProject;
    x: number;
    y: number;
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<SidebarProject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SidebarProject | null>(null);
  const [deletingTarget, setDeletingTarget] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  return (
    <>
      {/* 「项目」分组紧跟全局项之后（不再 `mt-auto` 顶到视口底部，避免中间大片空白）。
        **图标档不再整组隐藏**（ISSUE #1691）：此前挂 `collapsible=icon:hidden`，窗口一窄
        用户就看不见也切不了项目；现在缩略态每项都是带图标 + 名称 tooltip 的方块。 */}
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              {/* 「项目」分组头行 = 「所有项目」视图（`works`）的常驻导航项（ISSUE #6232）：
               * 此前整行只是一个折叠开关，打开这一屏要么点组内「查看全部」、要么经命令面板，
               * 打开后还得去「临时页签」组找那条「项目」页签。现在头行拆成两个动作点：
               *   · 标签位（图标 + 「项目」）＝ 打开 / 激活 `works` 视图；打开态与全局导航项
               *     同款（胶片 + 悬停 ✕），**不做「点行切换关闭」**——与全局项口径一致，
               *     关走悬停 ✕，避免误点关掉正在看的屏；
               *   · chevron ＝ 独立的折叠按钮（收起 / 展开项目列表），与标签位分开点击区
               *     —— Disclosure 的 Trigger 是整行一个按钮包不住双动作行，故直接用同族
               *     基元（`@base-ui/react/collapsible`）拼：chevron 是 Trigger（aria-expanded
               *     由基元挂），受控 `open` 由本地 state 管。
               * 图标轨：头行收成 48px 方块（与全局项同形，#1691），chevron 隐藏 —— 导航分组
               * 在图标轨上本就没有折叠控制，48px 里也塞不下三个动作。 */}
              <CollapsiblePrimitive.Root
                className="w-full"
                data-slot="projects-group"
                onOpenChange={setProjectsPanelOpen}
                open={projectsPanelOpen}
              >
                <SidebarProjectsHeader
                  active={active}
                  onCloseViewTab={onCloseViewTab}
                  onShowAllProjects={onShowAllProjects}
                  projectsPanelOpen={projectsPanelOpen}
                  worksTab={worksTab}
                />
                <CollapsiblePrimitive.Panel
                  className="mt-1 w-full"
                  data-slot="projects-panel"
                  hiddenUntilFound
                >
                  <SidebarMenu>
                    {projects.map((project) => (
                      <SidebarProjectRow
                        activeProjectId={activeProjectId}
                        insideProject={insideProject}
                        key={project.id}
                        onCloseViewTab={onCloseViewTab}
                        onContextMenu={(target, x, y) => {
                          setContextTarget({ project: target, x, y });
                        }}
                        onOpenProject={onOpenProject}
                        openProjectTabs={
                          viewTabs?.filter((tab) => tab.projectId === project.id) ?? []
                        }
                        project={project}
                      />
                    ))}
                  </SidebarMenu>
                  {info.loading ? (
                    <p className="text-ink-faint px-2 py-1 text-xs" role="status">
                      正在加载项目…
                    </p>
                  ) : info.serverOk ? (
                    info.total > projects.length ? (
                      <Button
                        className="text-ink-faint hover:text-ink h-auto w-full justify-start px-2 py-1 text-xs"
                        onClick={onShowAllProjects}
                        variant="link"
                      >
                        查看全部（共 {info.total} 个）
                      </Button>
                    ) : null
                  ) : (
                    <div className="text-warning-strong flex flex-wrap items-center gap-1 px-2 py-1 text-xs">
                      <span>服务端项目列表未拉到，仅显示本地项目</span>
                      <Button className="h-auto px-0 text-xs" onClick={info.onRetry} variant="link">
                        重试
                      </Button>
                    </div>
                  )}
                </CollapsiblePrimitive.Panel>
              </CollapsiblePrimitive.Root>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      {/* 「项目」行的右键菜单（ISSUE ）：锚点开在右键那个点上。 */}
      {contextTarget !== null && (
        <SidebarProjectsContextMenu
          onClose={() => {
            setContextTarget(null);
          }}
          onDelete={(project) => {
            setDeleteTarget(project);
            setContextTarget(null);
          }}
          onRename={(project) => {
            setRenameTarget(project);
            setContextTarget(null);
          }}
          target={contextTarget}
        />
      )}

      {/* 改名对话框（与右键菜单分开挂：菜单先收，对话框再开）。 */}
      {renameTarget !== null && (
        <RenameProjectDialog
          onClose={() => {
            setRenameTarget(null);
          }}
          project={renameTarget}
        />
      )}

      {/* 删除确认对话框：文案与项目页 / 「所有项目」屏同族 —— 侧栏行可能是
          服务端-only 行，这里按「本地+服务端一并删」的口径写。 */}
      {deleteTarget !== null && (
        <AppShellSidebarProjectDeleteDialog
          deleteError={deleteError}
          deleting={deletingTarget}
          onCancel={() => {
            if (!deletingTarget) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
          onDeleted={() => {
            setDeleteTarget(null);
            setDeleteError(null);
          }}
          onDeleteProject={onDeleteProject}
          onError={setDeleteError}
          onPendingChange={setDeletingTarget}
          target={deleteTarget}
        />
      )}
    </>
  );
};
