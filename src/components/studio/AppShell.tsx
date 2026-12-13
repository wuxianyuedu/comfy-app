"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Pencil, Trash2 } from "lucide-react";
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";

import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { RenameProjectDialog } from "./RenameProjectDialog";
import { Separator } from "~/components/ui/separator";
import { useHotkey } from "~/components/ui/use-hotkey";
import { CanvasGlyph } from "~/components/ui/canvas-glyph";
import { cn } from "~/lib/utils";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
} from "~/components/ui/sidebar";

import {
  sidebarPinnedViewIds,
  sidebarNavItems,
  isProjectTab,
  isSidebarLibraryItem,
  sidebarLibraryStartIndex,
  PROJECTS_ENTRY,
  type OpenableView,
  type WorkspaceView,
} from "./NavItems";
import { useSidebarLibraryGroupStore } from "./sidebar-library-group-store";
import { CommandPalette } from "./CommandPalette";
import { TopBar } from "./TopBar";
import { SidebarTempTabs } from "./SidebarTempTabs";
import { SidebarLaunchTimingsButton } from "./SidebarLaunchTimingsButton";
import { SidebarLibraryGroupHeader } from "./SidebarLibraryGroupHeader";
import { ShellTabContent } from "./ShellTabContent";
import { SidebarBrand } from "./SidebarBrand";
import { SidebarRowClose } from "./SidebarRowClose";
import { useToast } from "./ToastProvider";
import { useTitleBarTabsActive } from "./hooks/use-title-bar-tabs-active";
import { startPerfCollector } from "~/lib/perf/runtime-collector";
import { useTitleBarSlot } from "./TitleBarSlot";
import { isTabClosable, type ViewTab } from "./workspace-tabs";
import { ViewActionsProvider } from "./ViewActions";
import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";
import { COMFYUI_SHELL_TAB_ID } from "~/lib/shell/comfyui-view-switch";

/* 打开态胶片的 class（全局导航项 / 项目行共用，#5040 定位、#5059 悬浮拉宽、
 * #5566 折叠档收成图标方形、#5649 折叠档不再变大、#6390 收进按钮内容盒）：
 * 展开态是 size-6 浅底胶片；折叠成图标轨时按钮内容盒只有 16px（size-8! + p-2!），
 * 胶片若参与流内排版会 overflow 并把图标推右 6px，与临时页签的裸图标不对齐 ——
 * 所以折叠态把它**绝对定位**到按钮中心（absolute + left-1/2 + translate），图标回到按钮
 * 中心，与裸图标同列 —— 注意这时 left 是负的（滚到左缘外 8px），宽度百分数是
 * 按「按钮内容盒 + 8px」算的，所以任何 100%+N 的写法都会把右缘顶出按钮。
 * 尺寸两档都取 size-6（24px）：折叠档**不比展开档大** —— 收起后图标背景与展开时同大，
 * 读起来是同一枚图标，而不是「收起反而变大」（#5649）。
 * #6390 起从 28px 收到 24px 并让内层图标小一档（视觉 14px）：32px 的按钮里 28px 的方底
 * 只剩 2px 边距，配上**比内容盒还大**的 16px 图标（基类 [&_svg]:size-4 压过内联 size），
 * 读起来就是「背景框不住图标」；悬浮右扩的那几像素还会再顶出去（它就是这单的现场）。
 * 现在方底 24px（按钮里留 4px）+ 图标 14px（离底边 5px）；悬浮那一下也收在按钮里
 * （100%-5px，24px → 27px）—— 100% 是「滚到左缘外 8px 之后」的宽度（32px），
 * 所以 100%+N 一律越框。实测悬停 27px 时左 11 / 右 38，按钮右缘 40，四边都在框内。
 * 折叠档选中**只留这一枚胶片上的框**（`OPEN_TAB_ACTIVE_SHADOW_CLASS`）——一个状态一个形状
 * 线索：框与会居中/悬停右扩的胶片同生同灭；按钮外层的 `data-active:shadow` 与左缘
 * `::before` 竖线在这一档淡出（`COLLAPSED_SINGLE_SELECTION_CUE_CLASS`），否则 32px 里会叠出
 * 外 32px 框 + 内 28px 框 + 竖线 + 焦点环四层紫（#6282）。未打开页签的项没有这枚胶片，
 * 仍由 `ui/sidebar` 基类的框 + 竖线承担，线索不丢。
 * 按钮本身有 relative 可承载 absolute；折叠态打开项显式开 overflow-visible 并藏掉名称，
 * 免得扩出的底片被按钮裁掉 / 名称从轨里漏出来。 */
const OPEN_TAB_GLYPH_CLASS =
  "bg-primary-soft text-primary-strong inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-[width,box-shadow] duration-150 motion-reduce:transition-none group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-1/2 group-data-[collapsible=icon]:left-1/2 group-data-[collapsible=icon]:size-6 group-data-[collapsible=icon]:-translate-x-1/2 group-data-[collapsible=icon]:-translate-y-1/2 group-data-[collapsible=icon]:rounded-sm group-hover/menu-item:group-data-[collapsible=icon]:w-[calc(100%-5px)] group-focus-within/menu-item:group-data-[collapsible=icon]:w-[calc(100%-5px)] group-hover/menu-column:group-data-[collapsible=icon]:w-[calc(100%-5px)] [&_svg]:size-3.5";

/* 折叠档的选中框挂在打开态底上（#5566）：这一档的底不再铺满按钮（那不只是一个
 * 比框大一圈的方块，悬停向右扩之后还会把画在按钮上的 `data-active:shadow`
 * 整个盖掉，只剩左缘一条 —— 就是这单的现场）。把框挂到底上，它与底同生同灭、
 * 悬停拉宽时一起变宽。#6282 起同时**撤掉按钮外层那圈框与左竖线**，避免两圈紫框
 * 与竖线在 32px 内叠出；未打开页签的项不走这一档，仍用基类的框 + 竖线。
 * 选择器的两处讲究都是实测出来的：①要用 `data-[active]:`，裸的 `[data-active]:`
 * 会被编译成 `:is(data-active)`（把方括号当元素名，永不命中）；②`group-data-[…]:`
 * 要排在前面，这样折叠档这条才排到变体里 `data-active:shadow`（同一组、后出现者
 * 胜）之后，展开态继续由变体负责、这块底在展开态不画框。 */
const OPEN_TAB_ACTIVE_SHADOW_CLASS =
  "group-data-[collapsible=icon]:data-[active]:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]";

/* 有打开态胶片的项在折叠档撤掉「按钮外层框 + 左缘竖线」，只留胶片上的那一圈
 * （#6282）：两个修饰组都比基类 `data-active:*` 多一层 `.group[data-collapsible=icon]`，
 * 优先级更高；`cn` 的变体不同也不会把基类字符串合掉（用例仍钉基类）。 */
const COLLAPSED_SINGLE_SELECTION_CUE_CLASS =
  "group-data-[collapsible=icon]:data-[active]:shadow-none group-data-[collapsible=icon]:before:opacity-0";

/** 侧栏底部「项目」分组里列出的一条项目（只需 id + 展示名）。 */
export type SidebarProject = {
  id: string;
  name: string;
};

/** 侧栏底部「项目」分组（从 `AppShell` 拆出 —— §12.13：#4808 的右键菜单把
 *  `AppShell` 函数顶过 400 行闸）：入口行的折叠面板 + 项目行（打开态 / 关页签 /
 *  右键菜单）。新建项目的入口只留在「所有项目」屏与首页（ISSUE #6390：侧栏那条
 *  与项目界面上的入口重复）。右键菜单与改名对话框的状态只在本组消费，
 *  随组件一起搬；菜单与对话框走 Portal，DOM 位置不影响呈现。 */
function SidebarProjectsGroup({
  /** 当前视图（WorkspaceView）：头行的选中态 / 打开态判据读它（ISSUE #6232）。 */
  active,
  activeProjectId,
  insideProject,
  onCloseViewTab,
  onDeleteProject,
  onOpenProject,
  onShowAllProjects,
  projects,
  viewTabs,
}: {
  active: WorkspaceView;
  activeProjectId: string | null;
  insideProject: boolean;
  onCloseViewTab?: (key: string) => void;
  /** 删除项目（上层负责：本地+服务端一并删、关该项目页签、刷新活跃项目），
   *  与项目页左列表的删除入口同一条链路。 */
  onDeleteProject?: (id: string) => void;
  onOpenProject: (id: string) => void;
  onShowAllProjects: () => void;
  projects: Array<SidebarProject>;
  viewTabs?: Array<ViewTab>;
}) {
  const toast = useToast();
  /* 头行 chevron 的受控开合（ISSUE #6232）：面板缺省展开（与旧 Disclosure 的
   * defaultOpen 同口径）；标签位的「打开视图」不受面板开合影响，两件事正交。 */
  const [projectsPanelOpen, setProjectsPanelOpen] = useState(true);
  /* 「所有项目」视图的页签开着哪一张（头行打开态与 ✕ 的判据，与全局导航项同款）。 */
  const worksTab = viewTabs?.find((tab) => tab.view === PROJECTS_ENTRY.id && isTabClosable(tab));
  /* 「项目」行的右键菜单（ISSUE #4808）：开在右键那个点上（与画布菜单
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
                      className={cn(
                        "size-4 transition-transform",
                        projectsPanelOpen && "rotate-90",
                      )}
                    />
                  </CollapsiblePrimitive.Trigger>
                  <SidebarMenuButton
                    className={cn(
                      /* 关闭按钮悬停时行背景也带上悬停色（同全局导航项的组悬停接法）。 */
                      "group-hover/menu-item:bg-sidebar-accent group-hover/menu-item:text-sidebar-accent-foreground",
                      /* #5059：折叠态打开项放开 overflow，让悬浮拉宽的胶片不被裁。 */
                      worksTab !== undefined && "group-data-[collapsible=icon]:overflow-visible",
                      /* #6282：打开态项折叠档只留胶片框，撤外层框 + 左竖线。 */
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
                    <span className="group-data-[collapsible=icon]:sr-only">
                      {PROJECTS_ENTRY.label}
                    </span>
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
                <CollapsiblePrimitive.Panel
                  className="mt-1 w-full"
                  data-slot="projects-panel"
                  hiddenUntilFound
                >
                  <SidebarMenu>
                    {projects.map((project) => {
                      /* 这个项目当前开着哪些页签（ISSUE #4770）：任一项目类页签
                   挂着它 = 界面打开。打开态与关闭按钮和上方导航项同一套。 */
                      const openProjectTabs =
                        viewTabs?.filter((tab) => tab.projectId === project.id) ?? [];
                      return (
                        /* 行级悬停用独立组名 `group/row`（ISSUE #4812）：行内反馈只认
                     本行的 li，不吃外层分组的悬停（串色链条断在这里）。 */
                        <SidebarMenuItem className="group/row" key={project.id}>
                          <SidebarMenuButton
                            className={cn(
                              "group-hover/row:bg-sidebar-accent group-hover/row:text-sidebar-accent-foreground",
                              /* #5059：与全局导航项同款 —— 折叠态打开项放开 overflow，
                           让悬浮拉宽的胶片不被裁；名称显式隐藏不漏出轨外。 */
                              openProjectTabs.length > 0 &&
                                "group-data-[collapsible=icon]:overflow-visible",
                              /* #6282：打开态项折叠档只留胶片框，撤外层框 + 左竖线。 */
                              openProjectTabs.length > 0 && COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
                            )}
                            isActive={insideProject && project.id === activeProjectId}
                            onClick={() => {
                              onOpenProject(project.id);
                            }}
                            onContextMenu={(event) => {
                              /* 右键 = 项目菜单（编辑名称，ISSUE #4808）：
                           preventDefault 让全局兜底菜单（AppContextMenu）让位。 */
                              event.preventDefault();
                              setContextTarget({
                                project,
                                x: event.clientX,
                                y: event.clientY,
                              });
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
                                  /* #6282：项目行的选中框也移到胶片上（与全局导航项同款），撤掉原先的 `shadow-none` —— 外层框已由上一行在折叠档取消。 */
                                  insideProject &&
                                    project.id === activeProjectId &&
                                    OPEN_TAB_ACTIVE_SHADOW_CLASS,
                                )}
                                /* 同为按钮不转发的选中态：在胶片上按同一条件显式标一遍。 */
                                data-active={
                                  insideProject && project.id === activeProjectId ? "" : undefined
                                }
                                data-open-state="true"
                              >
                                <CanvasGlyph size={16} />
                              </span>
                            ) : (
                              <CanvasGlyph size={16} />
                            )}
                            <span className="group-data-[collapsible=icon]:sr-only">
                              {project.name}
                            </span>
                          </SidebarMenuButton>
                          {openProjectTabs.length > 0 ? (
                            /* 关闭按钮（悬停浮现）：关掉这个项目开着的**全部**页签
                         —— 侧栏这一行表达的是「项目界面」这个整体，不是其中
                         某一页；逐页关走项目内页签自己的出口。悬停组用行级
                         `row`（ISSUE #4812：不吃外层「项目」行的悬停）。 */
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
                    })}
                  </SidebarMenu>
                </CollapsiblePrimitive.Panel>
              </CollapsiblePrimitive.Root>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      {/* 「项目」行的右键菜单（ISSUE #4808）：锚点开在右键那个点上。 */}
      {contextTarget !== null && (
        <DropdownMenu
          onOpenChange={(open) => {
            if (!open) {
              setContextTarget(null);
            }
          }}
          open
        >
          {/* 零尺寸定位锚点（与 CanvasContextMenu 同一手法）：菜单开在右键那个点上。 */}
          <DropdownMenuTrigger
            aria-hidden
            className="pointer-events-none fixed size-0"
            style={{ left: contextTarget.x, top: contextTarget.y }}
            tabIndex={-1}
          />
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => {
                  setRenameTarget(contextTarget.project);
                  setContextTarget(null);
                }}
              >
                <Pencil data-icon="inline-start" size={14} />
                <span>编辑名称</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setDeleteTarget(contextTarget.project);
                  setContextTarget(null);
                }}
                variant="destructive"
              >
                <Trash2 data-icon="inline-start" size={14} />
                <span>删除项目</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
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
        <ConfirmDialog
          cancelLabel="取消"
          confirmLabel="删除项目"
          danger
          description={
            `即将永久删除「${deleteTarget.name || "未命名项目"}」。\n` +
            `该操作不可撤销，画布内的节点与连线将一并丢失。\n` +
            `该项目的生成任务、成片与工坊内容（含磁盘产物）也将一并删除。`
          }
          onClose={() => {
            setDeleteTarget(null);
          }}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(null);
            onDeleteProject?.(target.id);
            toast.success(`已删除项目「${target.name}」`);
          }}
          open
          title="删除此画布项目？"
        />
      )}
    </>
  );
}

export type AppShellProps = {
  /** 当前视图（决定侧栏高亮与顶部标题）。 */
  active: WorkspaceView;
  /** 存储里那一格活跃 id，不等于「用户此刻在这个项目里」：首页等全局视图也持有它，
   *  直接当高亮判据会让某项看着被选中、内容却一处没显（ISSUE #1691 第 2 条）；
   *  高亮改由 `insideProject` 按 `active` 视图位置判定。 */
  activeProjectId: string | null;
  activeViewKey?: string;
  /** 主内容。各视图只往这里塞东西，外壳细节（侧栏 / 顶栏 / 滚动容器）不归它们管。 */
  children: ReactNode;
  /** 首帧侧栏展开态。由服务端读 `sidebar_state` cookie 传来（见 `ui/sidebar` 里那段说明）；不传按展开。 */
  defaultSidebarOpen?: boolean;
  /** 生图暂停闸是否开启（ISSUE #5143）：由有 tRPC Provider 的装配层传入，
   *  侧栏「队列」行据此在页签上显示「暂停」角标；缺省 false。 */
  generationPaused?: boolean;
  onCloseViewTab?: (key: string) => void;
  /** 删除项目（侧栏「项目」行右键菜单）：上层负责删本地+服务端、关页签、刷新。 */
  onDeleteProject?: (id: string) => void;
  /** 点开某个项目 → 进入项目界面（画布为其默认页签）。 */
  onOpenProject: (id: string) => void;
  /** 打开设置 —— 切到 `settings` **视图页签**（与历史 / 队列 / 控制台同一套），
   *  不再是 workspace 上的一层浮层，也不跳 `/settings` 路由：组件树因此不卸载。 */
  onOpenSettings: () => void;
  onOpenView?: (view: WorkspaceView) => void;
  /** 切换视图。 */
  onSelect: (view: WorkspaceView) => void;
  onSelectViewTab?: (key: string) => void;
  /** 「查看全部」→ 项目网格落地页（works）。 */
  onShowAllProjects: () => void;
  openableViews?: Array<OpenableView>;
  projectNameOf?: (projectId: string | null) => string | null | undefined;
  /** 底部「项目」分组列出的项目（来自 canvas-store）。 */
  projects: Array<SidebarProject>;
  /** 视图页签（首页 / 模型 / 工坊·项目名 …）。侧栏据此渲染打开态与「临时页签」组。 */
  viewTabs?: Array<ViewTab>;
};

/**
 * 应用外壳 —— 左侧栏（`ui/sidebar`）+ 顶部工具条（`TopBar`）+ 主内容。
 * 侧栏顶部是常驻全局项（设置不在其中，入口在顶栏应用菜单）；其下是「临时页签」组
 * （已打开的页签，ISSUE #4770 起）；底部是「项目」折叠分组。项目类视图是视图页签
 * （入口在「临时页签」组的「+」菜单），按分区归属定型、不随视图漂移。
 */
export function AppShell({
  active,
  onSelect,
  onOpenSettings,
  defaultSidebarOpen,
  projects,
  activeProjectId,
  onOpenProject,
  onShowAllProjects,
  viewTabs,
  activeViewKey,
  generationPaused = false,
  projectNameOf,
  onSelectViewTab,
  onCloseViewTab,
  onDeleteProject,
  openableViews,
  onOpenView,
  children,
}: AppShellProps) {
  /* 全局命令面板（⌘/Ctrl+K）。状态留在这里：搜索按钮在 TopBar、键盘监听用
   * P20 唯一出口 useHotkey，面板本身由 CommandPalette 渲染。 */
  /* 桌面壳里标题行（拖拽区 + 窗口按钮）由 `ShellTabs` 组装后经插槽交下来，
   * 落在本壳的内容列顶部（ISSUE #3807）；页签已退役到侧栏「临时页签」组（#4770）。 */
  /* 运行时性能采集（#5195）：dev 默认开、生产默认关（NEXT_PUBLIC_PERF_COLLECT=1
   * 显式打开）；startPerfCollector 是模块级单例，重复渲染不会重复起。采集是旁路，
   * 任何异常都被它自己吞掉，不影响壳。 */
  useEffect(() => {
    startPerfCollector();
  }, []);
  const titleBarTabs = useTitleBarTabsActive();
  const titleBarSlot = useTitleBarSlot();
  /* 桌面壳的 iframe 页签（ComfyUI 等）：随「临时页签」组在侧栏列出（ISSUE #4770）。
     主应用页签不列 —— 它就是侧栏与内容这一整块。 */
  const shellTabs = useShellTabs((s) => s.tabs);
  const shellActiveTabId = useShellTabs((s) => s.activeTabId);
  const activateShellTab = useShellTabs((s) => s.activateTab);
  const closeShellTab = useShellTabs((s) => s.closeTab);
  const iframeTabs = useMemo(() => shellTabs.filter((tab) => tab.id !== MAIN_TAB_ID), [shellTabs]);
  /* 「临时页签」组不再列 ComfyUI 网页页签（ISSUE #6294 落点修正）：ComfyUI 的日志界面
     与网页界面都收在侧栏「ComfyUI」内部，由顶栏标题右侧的切换按钮来回切，不占临时页签。
     iframe 仍照常挂载渲染 —— 下面 `ShellTabContent` 用的是完整 `iframeTabs`。 */
  const tempTabsIframe = useMemo(
    () => iframeTabs.filter((tab) => tab.id !== COMFYUI_SHELL_TAB_ID),
    [iframeTabs],
  );
  /* iframe 页签激活 = 主应用内容整体让位（CSS 隐藏、保持挂载）。侧栏不在让位
     之列 —— 它是页签切换器的宿主（#4770），藏掉它用户就切不回主应用了
     （ISSUE #4898 的现场）。 */
  const shellTabActive = shellActiveTabId !== MAIN_TAB_ID;
  const [commandOpen, setCommandOpen] = useState(false);
  useHotkey({ key: "k", mod: true }, () => {
    setCommandOpen(true);
  });

  /* 侧栏列表 —— 与 `globalNavItems()` 的差别只有一处：设置不在侧栏列
     （它已经撤到顶栏右上角的菜单里，见 `sidebarNavItems` 的说明）。 */
  const navItems = sidebarNavItems();

  /* 「素材库」分组（八个沉淀型库共用一个可折叠分类）：组头插在组内第一项之前，
     收起时组内行整行隐藏。折叠态是本机偏好（`useSidebarLibraryGroupStore`），
     默认展开；水合放在挂载后 —— 侧栏全局常驻，创建期读 storage 会撞 SSR 首帧
     与客户端首帧不一致（与 `launch-timings-entry-store` 同一族坑，ISSUE #5011）。 */
  const libraryGroupOpen = useSidebarLibraryGroupStore((state) => state.open);
  const hydrateLibraryGroup = useSidebarLibraryGroupStore((state) => state.hydrate);
  const toggleLibraryGroup = useSidebarLibraryGroupStore((state) => state.toggle);
  const libraryGroupStart = sidebarLibraryStartIndex(navItems);
  useEffect(() => {
    hydrateLibraryGroup();
  }, [hydrateLibraryGroup]);

  /* 「临时页签」组列的视图页签：侧栏常驻项不重复列（ISSUE #3740）；项目类页签
     也不列（ISSUE #4798：项目在「项目」分组里已有打开态，再列一条是重复）；
     「所有项目」（works）也不列（ISSUE #6232：它的常驻代表是「项目」分组头行）——
     这里只剩瞬时页签（设置等）与桌面壳 iframe 页签。首页属于常驻项，一并不进。 */
  const pinnedViewIds = sidebarPinnedViewIds();
  const stripTabs =
    viewTabs?.filter(
      (tab) =>
        !pinnedViewIds.has(tab.view) &&
        !isProjectTab(tab.view) &&
        /* 「所有项目」（works）也不列（ISSUE #6232）：它的常驻代表是「项目」分组头行，
         *  再列一条临时页签是与头行字面撞车的重复。 */
        tab.view !== PROJECTS_ENTRY.id,
    ) ?? [];

  /* 「用户此刻在这个项目里」判据是**视图位置**而非存储里的活跃 id：活跃 id 跨视图常驻
     （新建项目、从最近项目进来都会写），首页 / 模型 / 历史等全局视图上没有任何项目内容，
     直接比 id 会让分组里总有一项亮着（ISSUE #1691 第 2 条）。`isProjectTab` 的六个项目
     页签每屏只讲当前项目，只有那里「亮着的项」与屏幕内容才同一件事。 */
  const insideProject = isProjectTab(active);

  return (
    /* 视图动作槽的宿主在 `TopBar`、使用者是各视图（它的后代）—— 提供者因此
       必须裹住两者。见 `ViewActions` 里那段「为什么是槽不是注册表」。 */
    <ViewActionsProvider>
      <SidebarProvider className="h-full min-h-0" defaultOpen={defaultSidebarOpen}>
        <Sidebar collapsible="icon">
          {/* 底部避让全局固定状态栏（fixed bottom-0 h-6 = 24px、横跨整窗）：侧栏由
              SidebarProvider 的 min-h-svh 撑满整屏，内容贴底（或滚到底）时「临时页签」
              组的最后一行会落进这 24px 被盖住、点不到。留 pb-6 与主内容 /
              ScriptMarkdownEditor 同一口径（侧栏底部「设置」此前的避让同形，#987）。 */}
          {/* `data-rail-overflow="visible"`：图标轨上这一列里有「轨外」的东西 ——
            折叠轨的关闭钮落在按钮右缘外（见 `SidebarRowClose`），而 `SidebarContent`
            在图标档默认 `overflow-hidden` 会把它整块裁掉（看着在、点不到，
            ISSUE #6282）。判据收在 `ui/sidebar` 的容器上，这里只声明「本分组要出界」。 */}
          <SidebarContent className="pb-6" data-rail-overflow="visible">
            <SidebarBrand onHome={onSelect} />
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navItems.map((item, itemIndex) => {
                    const enabled = item.enabled !== false;
                    const previousGroup = navItems[itemIndex - 1]?.group;
                    const startsGroup =
                      item.group !== undefined && itemIndex > 0 && item.group !== previousGroup;
                    const subdued = item.group === "configure";
                    /* 「素材库」组内行：收起时整行隐藏（`hidden` 落成 display:none，
                       同时退出 Tab 序 —— 收起的组不该还能被键盘走进去）。组头自己
                       就是分隔线，这一项前不再补一条 `Separator`（两条线夹一行文字）。 */
                    const inLibraryGroup = isSidebarLibraryItem(item);
                    const libraryRowHidden = inLibraryGroup && !libraryGroupOpen;
                    const showsLibraryHeader = itemIndex === libraryGroupStart;
                    /* 这一项的视图当前开着哪一页（ISSUE #3740）：侧栏顶部列的是全局项，
                       无项目维度，取第一张命中的页签即可。首页是固定页签（恒在、不可关），
                       `isTabClosable` 判它为不可关 ⇒ 不会拿到打开态。 */
                    const openTab = viewTabs?.find(
                      (tab) => tab.view === item.id && isTabClosable(tab),
                    );
                    return (
                      <Fragment key={item.id}>
                        {/* 「素材库」组头：插在组内第一项之前（下标取自注册表，
                          新增一个库只改注册表那一行，组头会自动把它收进同一族）。 */}
                        {showsLibraryHeader && (
                          <SidebarLibraryGroupHeader
                            onToggle={toggleLibraryGroup}
                            open={libraryGroupOpen}
                          />
                        )}
                        {startsGroup && !showsLibraryHeader && (
                          <SidebarMenuItem aria-hidden className="pointer-events-none px-2 py-1">
                            <Separator className="bg-border-subtle" />
                          </SidebarMenuItem>
                        )}
                        <SidebarMenuItem className={cn(libraryRowHidden && "hidden")}>
                          {/* 未上线的视图留在列表里但禁用：移除会让「以后有这个」这件事消失，
                          禁用则给出「即将推出」（`tooltip` 里写明）。 */}
                          <SidebarMenuButton
                            className={cn(
                              /* 关闭按钮悬停时行背景也带上悬停色（ISSUE #3740 追加反馈）：
                               按钮是兄弟控件、盖在行右缘，光标落在它上面时行自身的 :hover
                               不触发；用组悬停变量把整行接成悬停态。 */
                              "group-hover/menu-item:bg-sidebar-accent group-hover/menu-item:text-sidebar-accent-foreground",
                              /* 配置 / 诊断组弱化一档（#5907）：入口不删、顺序不改，
                               只在同一列里让「日常创作」先被读到。 */
                              subdued && "text-ink-muted hover:text-ink",
                              /* 未上线的占位项要看着是禁用的：带 tooltip 的菜单按钮会被 Base UI
                               包一层 TooltipTrigger，`disabled` 不会落成原生属性，变体里的
                               `disabled:opacity-50` 因此不生效。这里显式置灰但不动
                               pointer-events —— 悬停仍要能弹出「即将推出」提示。 */
                              !enabled && "opacity-50",
                              /* #5059：折叠态打开项要放得下向右拉宽的胶片（否则被
                               按钮的 overflow-hidden 裁回 32px）。名称同批改 sr-only ——
                               否则 overflow 一放开，轨外的文字会从按钮里漏出来；
                               用 sr-only 而非 hidden，保留折叠态的可访问名。 */
                              openTab !== undefined &&
                                "group-data-[collapsible=icon]:overflow-visible",
                              /* #6282：打开态项折叠档只留胶片框，撤外层框 + 左竖线。 */
                              openTab !== undefined && COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
                            )}
                            disabled={!enabled}
                            /* 首页与其它导航项同一口径（#5689）：当前就停在这一页时
                             要有选中态，不再把首页排除在外。 */
                            isActive={active === item.id}
                            onClick={() => {
                              if (enabled) {
                                onSelect(item.id);
                              }
                            }}
                            tooltip={enabled ? item.label : `${item.label}（即将推出）`}
                          >
                            {openTab ? (
                              /* 打开态（ISSUE #3740 追加反馈）：图标落进一枚品牌色浅底胶片
                               （`primary-soft`，明暗两态自有值），读起来是「这一页在用」，
                               不再像「有通知」的角点。与「当前在这页」的选中指示条
                               （侧栏 `data-active`）是两个维度，互不替代。 */
                              <span
                                className={cn(
                                  OPEN_TAB_GLYPH_CLASS,
                                  /* 选中那一项的框画在这块底上（#5566）：折叠档的底不铺满
                                   按钮，画在按钮上的框会与它错开半圈；悬停时底还是那块底，
                                   框跟着一起变宽，不必再补 `shadow-none`。 */
                                  active === item.id && OPEN_TAB_ACTIVE_SHADOW_CLASS,
                                )}
                                /* 选中框的类挂在底上，判据也被搬到这一层（#5566）：
                                 `SidebarMenuButton` 的 `isActive` 只落成**按钮自己**的
                                 `data-active`，不会往 render 出来的子元素上转发，所以这里
                                 按同一个条件显式标一遍。 */
                                data-active={active === item.id ? "" : undefined}
                                data-open-state="true"
                              >
                                {item.icon}
                              </span>
                            ) : (
                              item.icon
                            )}
                            <span className="group-data-[collapsible=icon]:sr-only">
                              {item.label}
                            </span>
                            {item.id === "queue" && generationPaused ? (
                              <span className="bg-warning/10 text-warning-strong text-2xs rounded px-1.5 py-0.5 font-medium group-data-[collapsible=icon]:hidden">
                                暂停
                              </span>
                            ) : null}
                          </SidebarMenuButton>
                          {openTab ? (
                            /* 关闭按钮（ISSUE #3740）：只在悬停 / 聚焦时浮现 —— 打开态
                             已由图标胶片常驻表达，按钮不必一直占位。做成菜单按钮的
                             **兄弟**而不是子元素（button 里不许再套 button）；挂
                             `data-sidebar="menu-action"` 让按钮的
                             `group-has-data-[sidebar=menu-action]:pr-8` 自动给文字让位。
                             折叠成图标轨时收成图标右上角的角标（#4981），不再藏掉。 */
                            <SidebarRowClose
                              label={item.label}
                              onClose={() => {
                                onCloseViewTab?.(openTab.key);
                              }}
                            />
                          ) : null}
                        </SidebarMenuItem>
                      </Fragment>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            {/* 启动耗时侧栏常驻入口（ISSUE #5420）：落点配成「侧边栏常驻」时显示，
                与顶栏菜单里的那一项共用同一份时间线面板。默认不显示（收在右上角）。 */}
            <SidebarLaunchTimingsButton />

            {/* 「项目」分组（拆成子组件 —— §12.13：右键菜单把本函数顶过 400 行闸；
                内容与右键菜单的说明见 `SidebarProjectsGroup`）。 */}
            <SidebarProjectsGroup
              active={active}
              activeProjectId={activeProjectId}
              insideProject={insideProject}
              onCloseViewTab={onCloseViewTab}
              onDeleteProject={onDeleteProject}
              onOpenProject={onOpenProject}
              onShowAllProjects={onShowAllProjects}
              projects={projects}
              viewTabs={viewTabs}
            />

            {/* 「临时页签」组（ISSUE #4770）：顶部页签栏退役后，已打开的页签改在左侧列出
              —— 瞬时页（设置等）、项目类页（工坊·某项目）与桌面壳 iframe 页（ComfyUI），
              状态与其它侧栏项同一套（当前页高亮、悬停浮现关闭按钮）。没有要列的页签时
              整组不渲染，不给侧栏添一条空分组。#4792：排在「项目」分组之后。 */}
            {stripTabs.length + tempTabsIframe.length > 0 ? (
              <SidebarTempTabs
                activeIframeTabId={shellActiveTabId}
                activeViewKey={activeViewKey}
                iframeTabs={tempTabsIframe}
                onActivateIframeTab={activateShellTab}
                onCloseIframeTab={closeShellTab}
                onCloseViewTab={onCloseViewTab}
                onOpenView={onOpenView}
                onSelectViewTab={onSelectViewTab}
                openableViews={openableViews}
                projectNameOf={projectNameOf}
                viewTabs={stripTabs}
              />
            ) : null}
          </SidebarContent>

          {/* 原先这里有一个侧栏底「设置」—— 与列表里那一项是同一个动作的两处入口，
            而顶栏右上角的菜单本来就有一处的「设置」。三处收成一处后此处删除：
            一个动作只留一个入口，也顺带不再需要为底部状态栏 24px 让位的 `pb-6`。 */}

          {/* 边缘热区：点击/拖拽也能开合，官方自带。
            #6282：图标轨上它要让位给折叠轨的关闭钮（层级 + 悬停组两条），
              那一档的特例写在 `ui/sidebar` 的 `SidebarRail` 里 —— 在这里传
              className 传不动判定链（不是这一级拿到的 group 变量）。 */}
          <SidebarRail />
        </Sidebar>

        <SidebarInset className="bg-canvas text-ink min-w-0 overflow-hidden">
          {/* 顶部那一条（ISSUE #3807 摆位、#4770 退役页签）：桌面壳渲染 `ShellTabs` 经
              `TitleBarSlotProvider` 交下来的 `TitleBar`（拖拽区 + 窗口按钮）；浏览器 / dev
              没有这条 chrome，内容列直接从 TopBar 起。已打开的页签不再住这里 ——
              它们改在左侧栏「临时页签」组里列出。 */}
          {titleBarTabs && titleBarSlot ? titleBarSlot : null}

          <TopBar
            active={active}
            onOpenSearch={() => {
              setCommandOpen(true);
            }}
            onOpenSettings={onOpenSettings}
          />

          {/* 内容列：主应用内容与 iframe 页签内容（ComfyUI 等）同列、CSS 显隐切换
              —— 两者都保持挂载，切走不卸载（不丢 workspace 编辑态，ComfyUI 不因
              切回主应用而重载）。此前 iframe 激活时整棵壳在这里被藏掉，侧栏与
              窗口按钮一起消失，用户切不回主应用（ISSUE #4898）。 */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {/* 主应用内容：`pb-6` 给全局底部状态栏（根布局挂载的 24px 固定悬浮层）
                让位；iframe 页签不吃这条间距 —— 它要拿满内容列全部高度，容纳
                ComfyUI 自绘的底部控件（运行操作栏、扩展面板）。 */}
            <div
              aria-hidden={shellTabActive}
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col pb-6",
                shellTabActive && "hidden",
              )}
            >
              {children}
            </div>
            <ShellTabContent activeTabId={shellActiveTabId} tabs={iframeTabs} />
          </div>
        </SidebarInset>

        <CommandPalette
          active={active}
          onOpenChange={setCommandOpen}
          onSelect={onSelect}
          open={commandOpen}
        />
      </SidebarProvider>
    </ViewActionsProvider>
  );
}
