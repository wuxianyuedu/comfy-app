"use client";

// 侧栏底部「项目」分组（#6444 从 `AppShell.tsx` 拆出）：打开态胶片的三段 class、
// 分组条目形状，以及入口行折叠面板 + 项目行（打开态 / 关页签 / 右键菜单 / 改名 / 删除）。
// 菜单与对话框走 Portal，DOM 位置不影响呈现，所以整组连同它自己的状态一起搬出来。

import { useState } from "react";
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
import { RenameProjectDialog } from "../panels/RenameProjectDialog.tsx";
import { CanvasGlyph } from "~/components/ui/canvas-glyph";
import { cn } from "~/lib/utils";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "~/components/ui/sidebar";

import { PROJECTS_ENTRY, type WorkspaceView } from "../panels/NavItems.tsx";
import { SidebarRowClose } from "../panels/SidebarRowClose.tsx";
import { useToast } from "../panels/ToastProvider.tsx";
import { isTabClosable, type ViewTab } from "../canvas/workspace-tabs.ts";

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
export const OPEN_TAB_GLYPH_CLASS =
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
export const OPEN_TAB_ACTIVE_SHADOW_CLASS =
  "group-data-[collapsible=icon]:data-[active]:shadow-[inset_0_0_0_1px_var(--color-selection-edge)]";

/* 有打开态胶片的项在折叠档撤掉「按钮外层框 + 左缘竖线」，只留胶片上的那一圈
 * （#6282）：两个修饰组都比基类 `data-active:*` 多一层 `.group[data-collapsible=icon]`，
 * 优先级更高；`cn` 的变体不同也不会把基类字符串合掉（用例仍钉基类）。 */
export const COLLAPSED_SINGLE_SELECTION_CUE_CLASS =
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
}) => {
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
};
