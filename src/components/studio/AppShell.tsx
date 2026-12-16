"use client";

// 应用外壳：左侧栏（`ui/sidebar`）+ 顶部工具条（`TopBar`）+ 主内容。
// #6444 拆件：侧栏「项目」分组与打开态胶片的 class 搬到 `AppShellSidebarProjects.tsx`，
// 本文件只剩外壳本体与它自己的 props。

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";

import { Separator } from "~/components/ui/separator";
import { useHotkey } from "~/components/ui/use-hotkey";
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
import { useTitleBarTabsActive } from "./hooks/use-title-bar-tabs-active";
import { startPerfCollector } from "~/lib/perf/runtime-collector";
import { useTitleBarSlot } from "./TitleBarSlot";
import { isTabClosable, type ViewTab } from "./workspace-tabs";
import {
  COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
  OPEN_TAB_ACTIVE_SHADOW_CLASS,
  OPEN_TAB_GLYPH_CLASS,
  SidebarProjectsGroup,
  type SidebarProject,
} from "./AppShellSidebarProjects";
import { ViewActionsProvider } from "./ViewActions";
import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";
import { COMFYUI_SHELL_TAB_ID } from "~/lib/shell/comfyui-view-switch";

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
export const AppShell = ({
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
}: AppShellProps) => {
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
};

/* 拆出去的两件原样再导出：`~/components/studio` 的导入面零改动
 * （`SidebarProject` 是 `AppShellProps.projects` 的元素类型，别处也按名取）。 */
export { SidebarProjectsGroup } from "./AppShellSidebarProjects";
export type { SidebarProject } from "./AppShellSidebarProjects";
