"use client";

// ── 工作台视图页签的逻辑层（规范 17 §17.2 第②层）
// 页签状态、sessionStorage 恢复/落盘、打开/选中/关闭三个动作收在这里。
// 按职责拆而非加注释分段：组件只留接线，页签规则的单测仍在 `workspace-tabs.ts` 那一层。

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  WS_TABS_KEY,
  HOME_VIEW,
  closeViewTab,
  dropProjectTabs,
  findTab,
  focusViewTab,
  initialWorkspaceTabs,
  openViewTab,
  parseWorkspaceTabs,
  serializeWorkspaceTabs,
  type WorkspaceTabsState,
} from "../canvas/workspace-tabs";
import {
  defaultSidebarTabConfig,
  isProjectTab,
  makeTransientJudge,
  type TransientJudge,
  type WorkspaceView,
} from "../panels/NavItems";
import { requestProjectSection, sectionFromView } from "../project-workspace/project-sections";
import type { SidebarTabConfig } from "~/lib/shell/sidebar-tab-behavior";
import { readSessionStorageItem, writeSessionStorageItem } from "~/lib/browser-storage";
import { clearActive, getActiveId, setActive } from "~/lib/project-canvas/canvas-store";
import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";
import { COMFYUI_SHELL_TAB_ID } from "~/lib/shell/comfyui-view-switch";
import { useSidebarTabConfigQuery } from "./use-sidebar-tab-config";

/** 合法视图白名单：持久化恢复与「请求切视图」的应用事件都按它收敛。 */
export const WORKSPACE_VIEWS: Array<WorkspaceView> = [
  "home",
  "project",
  "canvas",
  "models",
  "codefilm",
  /* 八个沉淀型资源库页（ISSUE #5331 / #5335 / #5826）：此前既有库没登记，存过
   * 这些页签后 parseWorkspaceTabs 会整份丢弃，navigateTo 也被静默收敛 —— 漏一项
   * 的后果不是报错，而是「开得了、恢复不了」。统一登记，唯一口径即这份表。 */
  "assets",
  "referenceLibrary",
  "characters",
  "style",
  "face",
  "costumes",
  "accessories",
  "effects",
  "works",
  "workshop",
  "library",
  "history",
  "queue",
  /* ComfyUI 屏（注册表里的全局项，见 `NavItems.tsx`）：漏登记的后果与上面几条同形
     —— 存过这一页签的 sessionStorage 会被整份丢弃、`workspace:navigate` 发它也被静默收敛。 */
  "comfyui",
  "film",
  "workflows",
  "outputs",
  "console",
  "settings",
  "uiKit",
  /* 这两个此前不是视图（侧栏「全局浮层入口」点开弹窗），所以不在白名单里。
     改成视图页签后必须登记：漏一个的后果不是报错，而是**这一页开不了也恢复不了**
     —— `navigateTo` 与 sessionStorage 恢复都按这份白名单收敛未知 id。 */
  "model-adapters",
  "model-test",
  "mode-contract",
];

/**
 * 切视图 / 切页签后该激活哪个壳页签（#6599）：落到 ComfyUI 视图、且上次停在「网页」档
 * （内嵌 iframe 页签仍在）→ 回网页（iframe keep-alive，只切激活页、不重载）；否则回主应用。
 * 其它视图一律主应用（#4898「切走离开 iframe、否则点了没反应」不变）。
 */
function shellTabForView(view: WorkspaceView | undefined): string {
  const state = useShellTabs.getState();
  if (
    view === "comfyui" &&
    state.comfyuiSlot === "comfyui" &&
    state.tabs.some((tab) => tab.id === COMFYUI_SHELL_TAB_ID)
  ) {
    return COMFYUI_SHELL_TAB_ID;
  }
  return MAIN_TAB_ID;
}

function readTabsState(): WorkspaceTabsState | null {
  /* 走安全出口（ISSUE #4287）：隐私模式 / 存储被禁 / 配额满时不抛——
   * 这里的读写在 effect（commit 阶段）里，异常会打断渲染。 */
  const raw = readSessionStorageItem(WS_TABS_KEY);
  if (raw === null || raw === "") {
    return null;
  }
  return parseWorkspaceTabs(raw, WORKSPACE_VIEWS);
}

function writeTabsState(state: WorkspaceTabsState, isTransient: TransientJudge): void {
  writeSessionStorageItem(WS_TABS_KEY, serializeWorkspaceTabs(state, isTransient));
}

export type WorkspaceTabsController = {
  /** 当前页签 key。 */
  activeKey: string;
  /** 项目被删除后关掉它名下的页签（关的是当前页则按规则落回左邻/首页）。 */
  closeProjectTabs: (projectId: string) => void;
  /** 页签条上点关闭。 */
  closeTab: (key: string) => void;
  /** 打开/聚焦一个视图页签（侧栏、首页入口、应用事件都走这里）。
   *  项目页内跳转可显式传入所属项目 id，避免依赖全局活跃项目。 */
  navigateTo: (view: WorkspaceView, projectIdOverride?: string | null) => void;
  /** 页签条上点某一页。 */
  selectTab: (key: string) => void;
  /** 页签列表（渲染页签条用）。 */
  tabs: WorkspaceTabsState["tabs"];
  /** 当前视图 —— 组件里那一大段 `switch (viewMode)` 的判据来源。 */
  viewMode: WorkspaceView;
};

export function useWorkspaceTabs(): WorkspaceTabsController {
  const [tabsState, setTabsState] = useState<WorkspaceTabsState>(initialWorkspaceTabs);
  const activateShellTab = useShellTabs((s) => s.activateTab);

  /* 界面页签的行为（ISSUE #3623 / #3798）：「这一屏切走时关不关」由配置面决定。
   * 服务端那份还没取回时用**项目默认**（编译进产物的那份）—— 于是「配置还没到」
   * 与「配置就是默认」在界面上是同一件事，那正是它们该有的样子。
   * 兜底那份**只算一次**：它每次调用都是一份新对象，而判据是按引用 memo 的
   * （判据一变，下面三个动作的 useCallback 全要重造）。 */
  const configQuery = useSidebarTabConfigQuery();
  const fallbackConfig = useMemo(() => defaultSidebarTabConfig(), []);
  const config: SidebarTabConfig = configQuery.data?.config ?? fallbackConfig;
  const isTransient = useMemo(() => makeTransientJudge(config), [config]);

  /* ── 恢复：把上次离开时的页签从 sessionStorage 播回来 ──
   * 不能放进 `useState` 初始值：SSR 读不到 sessionStorage、hydration 不重跑 initializer，恢复永远不生效。
   * 「恢复跑过没有」布尔量**拦不住**落盘：两个 effect 同 commit，恢复只是 setTabsState（下一轮才生效），
   * 落盘拿到仍是只有首页的初始态、把存储冲掉（ISSUE #1501 / #1727）。正确判据：`hydrated` 状态（非 ref）已对过账。 */
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    const restored = readTabsState();
    if (restored) {
      // 跳过 hydration 窗口后恢复，避免对 SSR 渲染树造成级联 setState。
      // oxlint-disable-next-line react/set-state-in-effect -- 该处同步回写状态是受控派生的刻意写法，不送入渲染循环（规范 §8 边界）
      setTabsState(restored);
    }
    setHydrated(true);
  }, []);
  useEffect(() => {
    /* 对账完成前一律不落盘（机制见上）：否则挂载这一轮会先把初始态（只有首页
       一页）写进 sessionStorage，把用户存好的列表冲掉，随后才读到空。
       落盘**不等**配置面取回（ISSUE #3657）：页签的存与取都在客户端
       （sessionStorage），等一趟服务端往返才落盘，等于把「刷新后仍在」这条
       客户端不变式押在服务端可用性上 —— 配置接口一旦没答上来（GA 每日档的
       e2e 桩、或任何后端故障），页签就再也不落盘，新建项目刷新后回到首页。
       判据未取回时本就回落项目默认，落盘形状与界面所见一致；配置取回后判据
       变化，这里的依赖会把最新判据下的状态重写一遍。 */
    if (!hydrated) {
      return;
    }
    writeTabsState(tabsState, isTransient);
  }, [tabsState, hydrated, isTransient]);
  useEffect(() => {
    /* 活跃项目始终跟随当前页签：切换 / 关闭 / 删除 / 重启恢复后，页签绑定的
     * projectId 与全局活跃项目保持一致；当前页不是项目页签时清空。 */
    if (!hydrated) {
      return;
    }
    const activeTab = findTab(tabsState.tabs, tabsState.activeKey);
    const projectId = activeTab?.projectId;
    if (projectId !== null && projectId !== undefined && projectId !== "") {
      setActive(projectId);
    } else {
      clearActive();
    }
  }, [tabsState, hydrated]);

  /* 当前视图 id —— 判据只认「视图」，同一视图的两个项目页签算同一屏。
   * 「界面打开」的日志（含耗时）不在这里写：它要等这一屏**内容真的挂载**才算
   * 数，落在 `WorkspaceViewStack` + `ViewOpenReport`（见那两处的说明）。 */
  const viewMode: WorkspaceView = findTab(tabsState.tabs, tabsState.activeKey)?.view ?? HOME_VIEW;

  const navigateTo = useCallback(
    (view: WorkspaceView, projectIdOverride?: string | null) => {
      /* 项目页内跳转显式携带页签自己的 projectId；其余入口读同步过的全局
       * 活跃项目（页签状态变更后的同步 effect 保证二者一致）。 */
      const projectId = projectIdOverride === undefined ? getActiveId() : projectIdOverride;
      setTabsState((prev) => openViewTab(prev, view, projectId, isTransient));
      /* 切视图时把壳的激活页带回主应用（#4898「点了没反应」）；但落回 ComfyUI 视图时按
         上次那档恢复（网页档且页签仍在 → 回 iframe，不重载）（#6599）。 */
      activateShellTab(shellTabForView(view));
      /* 一项目一页签（ISSUE #4765）：项目级视图都落在同一个页签上，「这次想去
       * 哪一屏」由项目页内的左侧列表表达 —— 把请求的视图翻译成分区交给它。
       * 广播带 projectId：多个项目页签同场时，只有目标项目的容器响应。 */
      if (projectId !== null && projectId !== "" && isProjectTab(view)) {
        requestProjectSection(projectId, sectionFromView(view));
      }
    },
    [activateShellTab, isTransient],
  );

  const closeProjectTabs = useCallback((projectId: string) => {
    setTabsState((prev) => dropProjectTabs(prev, projectId));
  }, []);

  const selectTab = useCallback(
    (key: string) => {
      /* 切到某个项目页签时让「活跃项目」跟着走（ISSUE #4765）：画布 / 工坊 /
       * 成片内部都在挂载与保存时读 getActiveId()，多项目页签同场时它必须等于
       * 当前可见的那一页，否则会把内容写进别的项目。 */
      const targetTab = findTab(tabsState.tabs, key);
      const targetProjectId = targetTab?.projectId;
      if (targetProjectId !== null && targetProjectId !== undefined && targetProjectId !== "") {
        setActive(targetProjectId);
      }
      // 切页的规则（含「切走的若是瞬时页则退场」）都在 `focusViewTab`，
      // 这里不自己判：找不到这一页时它原样返回，不会把当前页指向空白。
      setTabsState((prev) => focusViewTab(prev, key, isTransient));
      /* 切视图页签时把壳的激活页带回主应用（#4898「点了没反应」）；落回 ComfyUI 视图时
         按上次那档恢复（网页档且页签仍在 → 回 iframe，不重载）（#6599）。 */
      activateShellTab(shellTabForView(targetTab?.view));
    },
    [activateShellTab, isTransient, tabsState.tabs],
  );

  const closeTab = useCallback(
    (key: string) => {
      // 回落与可关性都由 closeViewTab 那条规则决定，视图/装配层不自己判。
      setTabsState((prev) => closeViewTab(prev, key, isTransient));
    },
    [isTransient],
  );

  return {
    tabs: tabsState.tabs,
    activeKey: tabsState.activeKey,
    viewMode,
    navigateTo,
    closeProjectTabs,
    selectTab,
    closeTab,
  };
}
