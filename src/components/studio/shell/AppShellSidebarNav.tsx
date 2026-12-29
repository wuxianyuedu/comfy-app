"use client";

/** 应用外壳侧栏的导航分组：全局常驻项列表、「素材库」折叠组头与打开态胶片。
 *  从 `AppShell` 拆出的展示组件，只吃 props 与回调，不取数。 */

import { Separator } from "~/components/ui/separator";
import { cn } from "~/lib/utils";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "~/components/ui/sidebar";

import { isSidebarLibraryItem, type NavItem, type WorkspaceView } from "../panels/NavItems";
import { SidebarLibraryGroupHeader } from "../panels/SidebarLibraryGroupHeader";
import { SidebarRowClose } from "../panels/SidebarRowClose";
import { isTabClosable, type ViewTab } from "../canvas/workspace-tabs";
import {
  COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
  OPEN_TAB_ACTIVE_SHADOW_CLASS,
  OPEN_TAB_GLYPH_CLASS,
} from "./AppShellSidebarProjects";

type SidebarNavRowModel = {
  enabled: boolean;
  libraryRowHidden: boolean;
  openTab: ViewTab | undefined;
  showsLibraryHeader: boolean;
  startsGroup: boolean;
  subdued: boolean;
};

type SidebarNavRowProps = {
  active: WorkspaceView;
  generationPaused: boolean;
  item: NavItem;
  itemIndex: number;
  libraryGroupOpen: boolean;
  libraryGroupStart: number;
  onCloseViewTab?: ((key: string) => void) | undefined;
  onSelect: (view: WorkspaceView) => void;
  previousGroup: string | undefined;
  toggleLibraryGroup: () => void;
  viewTabs?: Array<ViewTab> | undefined;
};

function sidebarRowModel({
  item,
  itemIndex,
  libraryGroupOpen,
  libraryGroupStart,
  previousGroup,
  viewTabs,
}: Pick<
  SidebarNavRowProps,
  "item" | "itemIndex" | "libraryGroupOpen" | "libraryGroupStart" | "previousGroup" | "viewTabs"
>): SidebarNavRowModel {
  const enabled = item.enabled !== false;
  const startsGroup = item.group !== undefined && itemIndex > 0 && item.group !== previousGroup;
  const subdued = item.group === "configure";
  /* 「素材库」组内行：收起时整行隐藏（`hidden` 落成 display:none，
     同时退出 Tab 序 —— 收起的组不该还能被键盘走进去）。组头自己
     就是分隔线，这一项前不再补一条 `Separator`（两条线夹一行文字）。 */
  const inLibraryGroup = isSidebarLibraryItem(item);
  const libraryRowHidden = inLibraryGroup && !libraryGroupOpen;
  const showsLibraryHeader = itemIndex === libraryGroupStart;
  /* 这一项的视图当前开着哪一页：侧栏顶部列的是全局项，
     无项目维度，取第一张命中的页签即可。首页是固定页签（恒在、不可关），
     `isTabClosable` 判它为不可关 ⇒ 不会拿到打开态。 */
  const openTab = viewTabs?.find((tab) => tab.view === item.id && isTabClosable(tab));
  return { enabled, libraryRowHidden, openTab, showsLibraryHeader, startsGroup, subdued };
}

function sidebarRowButtonClassName(model: SidebarNavRowModel): string {
  return cn(
    /* 关闭按钮悬停时行背景也带上悬停色：按钮是兄弟控件、盖在行右缘，
       光标落在它上面时行自身的 :hover 不触发；用组悬停变量把整行接成悬停态。 */
    "group-hover/menu-item:bg-sidebar-accent group-hover/menu-item:text-sidebar-accent-foreground",
    /* 配置 / 诊断组弱化一档：入口不删、顺序不改，只在同一列里让
       「日常创作」先被读到。 */
    model.subdued && "text-ink-muted hover:text-ink",
    /* 未上线的占位项要看着是禁用的：带 tooltip 的菜单按钮会被 Base UI
       包一层 TooltipTrigger，`disabled` 不会落成原生属性，变体里的
       `disabled:opacity-50` 因此不生效。这里显式置灰但不动
       pointer-events —— 悬停仍要能弹出「即将推出」提示。 */
    !model.enabled && "opacity-50",
    /* 折叠态打开项要放得下向右拉宽的胶片（否则被按钮的
       overflow-hidden 裁回 32px）。名称同批改 sr-only —— 否则 overflow
       一放开，轨外的文字会从按钮里漏出来；用 sr-only 而非 hidden，
       保留折叠态的可访问名。 */
    model.openTab !== undefined && "group-data-[collapsible=icon]:overflow-visible",
    /* 打开态项折叠档只留胶片框，撤外层框 + 左竖线。 */
    model.openTab !== undefined && COLLAPSED_SINGLE_SELECTION_CUE_CLASS,
  );
}

/** 打开态项的图标：落进品牌色浅底胶片，直到用户把它关掉。 */
const SidebarNavRowIcon = ({
  active,
  item,
  openTab,
}: {
  active: WorkspaceView;
  item: NavItem;
  openTab: ViewTab | undefined;
}) => {
  if (openTab === undefined) {
    return item.icon;
  }
  return (
    /* 打开态追加反馈：图标落进一枚品牌色浅底胶片（`primary-soft`，
       明暗两态自有值），读起来是「这一页在用」，不再像「有通知」的
       角点。与「当前在这页」的选中指示条（侧栏 `data-active`）是两个
       维度，互不替代。 */
    <span
      className={cn(
        OPEN_TAB_GLYPH_CLASS,
        /* 选中那一项的框画在这块底上：折叠档的底不铺满按钮，
           画在按钮上的框会与它错开半圈；悬停时底还是那块底，框跟着
           一起变宽，不必再补 `shadow-none`。 */
        active === item.id && OPEN_TAB_ACTIVE_SHADOW_CLASS,
      )}
      /* 选中框的类挂在底上，判据也被搬到这一层：
         `SidebarMenuButton` 的 `isActive` 只落成**按钮自己**的
         `data-active`，不会往 render 出来的子元素上转发，所以这里
         按同一个条件显式标一遍。 */
      data-active={active === item.id ? "" : undefined}
      data-open-state="true"
    >
      {item.icon}
    </span>
  );
};

const SidebarNavRow = ({
  active,
  generationPaused,
  item,
  itemIndex,
  libraryGroupOpen,
  libraryGroupStart,
  onCloseViewTab,
  onSelect,
  previousGroup,
  toggleLibraryGroup,
  viewTabs,
}: SidebarNavRowProps) => {
  const model = sidebarRowModel({
    item,
    itemIndex,
    libraryGroupOpen,
    libraryGroupStart,
    previousGroup,
    viewTabs,
  });
  const openTab = model.openTab;

  return (
    <>
      {/* 「素材库」组头：插在组内第一项之前（下标取自注册表，
        新增一个库只改注册表那一行，组头会自动把它收进同一族）。 */}
      {model.showsLibraryHeader ? (
        <SidebarLibraryGroupHeader onToggle={toggleLibraryGroup} open={libraryGroupOpen} />
      ) : null}
      {model.startsGroup && !model.showsLibraryHeader ? (
        <SidebarMenuItem aria-hidden className="pointer-events-none px-2 py-1">
          <Separator className="bg-border-subtle" />
        </SidebarMenuItem>
      ) : null}
      <SidebarMenuItem className={cn(model.libraryRowHidden && "hidden")}>
        {/* 未上线的视图留在列表里但禁用：移除会让「以后有这个」这件事消失，
        禁用则给出「即将推出」（`tooltip` 里写明）。 */}
        <SidebarMenuButton
          className={sidebarRowButtonClassName(model)}
          disabled={!model.enabled}
          /* 首页与其它导航项同一口径：当前就停在这一页时要有选中态，
             不再把首页排除在外。 */
          isActive={active === item.id}
          onClick={() => {
            if (model.enabled) {
              onSelect(item.id);
            }
          }}
          tooltip={model.enabled ? item.label : `${item.label}（即将推出）`}
        >
          <SidebarNavRowIcon active={active} item={item} openTab={openTab} />
          <span className="group-data-[collapsible=icon]:sr-only">{item.label}</span>
          {item.id === "queue" && generationPaused ? (
            <span className="bg-warning/10 text-warning-strong text-2xs rounded px-1.5 py-0.5 font-medium group-data-[collapsible=icon]:hidden">
              暂停
            </span>
          ) : null}
        </SidebarMenuButton>
        {openTab === undefined ? null : (
          /* 关闭按钮：只在悬停 / 聚焦时浮现 —— 打开态已由图标胶片常驻表达，
             按钮不必一直占位。做成菜单按钮的**兄弟**而不是子元素（button 里
             不许再套 button）；挂 `data-sidebar="menu-action"` 让按钮的
             `group-has-data-[sidebar=menu-action]:pr-8` 自动给文字让位。
             折叠成图标轨时收成图标右上角的角标，不再藏掉。 */
          <SidebarRowClose
            label={item.label}
            onClose={() => {
              onCloseViewTab?.(openTab.key);
            }}
          />
        )}
      </SidebarMenuItem>
    </>
  );
};

export const AppShellSidebarNav = ({
  active,
  generationPaused,
  libraryGroupOpen,
  libraryGroupStart,
  navItems,
  onCloseViewTab,
  onSelect,
  toggleLibraryGroup,
  viewTabs,
}: {
  active: WorkspaceView;
  generationPaused: boolean;
  libraryGroupOpen: boolean;
  libraryGroupStart: number;
  navItems: Array<NavItem>;
  onCloseViewTab?: ((key: string) => void) | undefined;
  onSelect: (view: WorkspaceView) => void;
  toggleLibraryGroup: () => void;
  viewTabs?: Array<ViewTab> | undefined;
}) => {
  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <SidebarMenu>
          {navItems.map((item, itemIndex) => (
            <SidebarNavRow
              active={active}
              generationPaused={generationPaused}
              item={item}
              itemIndex={itemIndex}
              key={item.id}
              libraryGroupOpen={libraryGroupOpen}
              libraryGroupStart={libraryGroupStart}
              onCloseViewTab={onCloseViewTab}
              onSelect={onSelect}
              previousGroup={navItems[itemIndex - 1]?.group}
              toggleLibraryGroup={toggleLibraryGroup}
              viewTabs={viewTabs}
            />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
};
