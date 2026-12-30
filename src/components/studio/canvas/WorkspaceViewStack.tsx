"use client";

/* ── WorkspaceViewStack · 打开的每一页视图的**常驻栈** ─────────────────
 * 这是「页签让打开的界面保持打开」的落点（ISSUE #1784 第 1 条）：收口前 `workspace/page.tsx` 用 `switch (viewMode)` 只渲染当前那一屏、切走即卸载（切回画布是空网、控制台命令断连、工坊草稿没了）；现在按**页签列表**逐屏取内容、叠在一起用 CSS 显隐切换，卸载只发生在关掉那一页时。
 * 单独成组件：页面函数已在长度阈值附近（规范 §12.13，400 行）。显隐用 `hidden` + `h-full`（与 `ShellTabs` 对 iframe 同一套，不碰 React 挂载状态）；非当前页补 `aria-hidden`，读屏不会挨个念十个隐藏视图。
 * 懒加载声明统一在 `./LazyViews`（自愈 + 预热只有一份实现）；一项目一页签（ISSUE #4765）之后，画布 / 工坊 / 资源库 / 产出 / 成片由项目页容器（`ProjectWorkspace`）按左列表分区拉起，这里只剩「project」一个项目分支。
 */

import { memo, useEffect, useMemo, useState } from "react";

import {
  HomePage,
  AuroraBackgroundHost,
  WorksGallery,
  ModelLibrary,
  HistoryList,
  WorkflowLibrary,
} from "~/components/studio/panels/index";
import type { RecentProject } from "~/components/studio/panels/index";
import { ProjectGate } from "~/components/studio/canvas/ProjectGate";
import { HeavyViewGate } from "~/components/studio/shell/HeavyViewGate";
import { isHeavyView } from "~/components/studio/shell/heavy-view";
import { isProjectTab } from "~/components/studio/panels/NavItems";
import type { ModelTestRetryPayload } from "~/components/studio/history/history-detail-derive";
import {
  AccessoryLibraryView,
  AssetLibraryView,
  CodeFilmWorkspaceView,
  CharacterLibraryView,
  ComfyuiControl,
  CostumeLibraryView,
  ConsoleView,
  EffectsLibraryView,
  FaceLibraryView,
  ModeContractView,
  ModelAdaptersView,
  ModelTestView,
  QueueMonitor,
  ReferenceLibraryView,
  SettingsView,
  StyleLibraryView,
  UIKitGalleryView,
  isLazyView,
} from "../shell/LazyViews";
import { ProjectWorkspace } from "../project-workspace/ProjectWorkspace";
import type { ViewTab } from "./workspace-tabs";
import type { WorkspaceView } from "../panels/NavItems";
import { ViewTabActiveProvider } from "../panels/ViewActions";
import { ViewOpenReport, ViewOpenedAtContext } from "../panels/ViewOpenReport";
import { startLazyViewPrefetch } from "../shell/lazy-view-prefetch";
import { ModelTestRetryProvider } from "../ModelTestRetryContext";

/* 非活跃视图降级的判据收在 ./heavy-view（默认降级 + 显式例外）：#5196 起不再
 * 在栈里手写白名单 —— 那份名单与注册表脱钩，漏掉了后来新增的六个资源库视图。 */

/** 页面侧交给视图栈的全部接线 —— 每一屏要用什么都在这里，栈自己不取数。 */
export type WorkspaceViewStackProps = {
  /** 当前页签 key。 */
  activeKey: string;
  /** 当前页签对应的**视图**（同一视图两个页签算同一屏）—— 打开耗时按它归属。 */
  activeView: WorkspaceView;
  /** 一次性预填载荷消费完的回调（#4841）：测试模型视图落定后清工作区的 pending state。 */
  onConsumeModelTestRetry: () => void;
  onConsumeSettingsSection: () => void;
  /** 删除一个项目（项目页内左列表底部的危险入口；上层删本地+服务端并关页签）。 */
  // oxlint-disable-next-line typescript/no-invalid-void-type -- 兼容同步上层回调与异步删除结果
  onDeleteProject: (projectId: string) => Promise<boolean> | void;
  /** 项目页签无活跃项目时，闸门的两个出口。 */
  onEnterProject: () => void;
  onExitProject: () => void;
  /** 项目视图内部的跳转（项目主页的四张卡）。第二参为当前页签绑定的项目 id。 */
  onNavigate: (view: WorkspaceView, projectId?: string | null) => void;
  onNewProject: () => void;
  onOpenCanvasProject: (id: string) => void;
  /** 队列屏的离线出口：切到侧栏「ComfyUI」页。 */
  onOpenComfyui: () => void;
  /** 手动重开新手引导（ISSUE #5881）：自动弹窗下线后只剩首页这个入口。 */
  onOpenOnboarding: () => void;
  onOpenProject: (id: string) => void;
  /** 队列屏的「视频队列」入口：打开只读视频队列弹窗（ISSUE #6165）。 */
  onOpenVideoQueue: () => void;
  /** 历史页「重试」折好的带参载荷（#4841）：工作区带到测试模型页预填 ——
   *  一次性载荷，落定后由 `onConsume…` 清。 */
  onReprintToModelTest: (payload: ModelTestRetryPayload) => void;
  /** 首页错误态的重试出口（#5809）。 */
  onRetryProjects: () => void;
  onShowAllProjects: () => void;
  pendingModelTestRetry: ModelTestRetryPayload | null;
  /** 项目列表首读状态（#5809）：空数据、加载中与失败三态分开。 */
  projectsError: string | null;
  projectsLoading: boolean;
  /** 最近项目（项目主页取名字用）。 */
  recentProjects: Array<RecentProject>;
  /** 设置：跳转时指定的目标分区（一次性载荷，交给设置视图落定后消费）。 */
  settingsSection: string | null;
  /** 打开的页签（顺序即叠放顺序；`ViewTab.key` 当 React key 与锚点）。 */
  tabs: Array<ViewTab>;
};

/** renderView 需要的外部接线 —— 单独收成一份对象，便于 memo 子组件逐项比较引用。 */
type ViewRenderDeps = Pick<
  WorkspaceViewStackProps,
  | "onConsumeModelTestRetry"
  | "onConsumeSettingsSection"
  | "onDeleteProject"
  | "onEnterProject"
  | "onExitProject"
  | "onNavigate"
  | "onNewProject"
  | "onOpenCanvasProject"
  | "onOpenComfyui"
  | "onOpenOnboarding"
  | "onOpenProject"
  | "onOpenVideoQueue"
  | "onReprintToModelTest"
  | "onRetryProjects"
  | "onShowAllProjects"
  | "pendingModelTestRetry"
  | "projectsError"
  | "projectsLoading"
  | "recentProjects"
  | "settingsSection"
>;

/** 某一个页签该渲染什么 —— 按页签取值（顶层纯函数，供 memo 子树稳定引用）。 */
function renderView(deps: ViewRenderDeps, tab: ViewTab) {
  const {
    onConsumeModelTestRetry,
    onConsumeSettingsSection,
    onDeleteProject,
    onEnterProject,
    onExitProject,
    onNavigate,
    onNewProject,
    onOpenCanvasProject,
    onOpenComfyui,
    onOpenOnboarding,
    onOpenProject,
    onOpenVideoQueue,
    onReprintToModelTest,
    onRetryProjects,
    onShowAllProjects,
    pendingModelTestRetry,
    projectsError,
    projectsLoading,
    recentProjects,
    settingsSection,
  } = deps;
  const view = tab.view;
  if (view === "home") {
    return (
      <HomePage
        onNewProject={onNewProject}
        onOpenCanvasProject={onOpenCanvasProject}
        onOpenHistory={() => {
          onNavigate("history");
        }}
        onOpenOnboarding={onOpenOnboarding}
        onOpenProject={onOpenProject}
        onRetryProjects={onRetryProjects}
        onShowAllProjects={onShowAllProjects}
        projectsError={projectsError}
        projectsLoading={projectsLoading}
        recentProjects={recentProjects}
      />
    );
  }
  // 项目优先闸门：进入项目界面（主页 / 画布 / 工坊 / 资源库 / 产出 / 成片）前必须先有项目。
  if (isProjectTab(view) && (tab.projectId === null || tab.projectId === "")) {
    return <ProjectGate onEnter={onEnterProject} onExit={onExitProject} />;
  }
  switch (view) {
    case "project": {
      return (
        <ProjectWorkspace
          onDeleteProject={onDeleteProject}
          onNavigate={onNavigate}
          projectId={tab.projectId ?? ""}
          projectName={recentProjects.find((p) => p.id === tab.projectId)?.name ?? "未命名项目"}
        />
      );
    }

    case "works": {
      return <WorksGallery onOpenCanvasProject={onOpenCanvasProject} onOpenTask={onOpenProject} />;
    }

    case "models": {
      return <ModelLibrary />;
    }

    case "history": {
      return <HistoryList onOpenTask={onOpenProject} onReprintToModelTest={onReprintToModelTest} />;
    }

    case "queue": {
      return <QueueMonitor onOpenComfyui={onOpenComfyui} onOpenVideoQueue={onOpenVideoQueue} />;
    }

    case "assets": {
      return (
        <AssetLibraryView
          onOpenHistory={() => {
            onNavigate("history");
          }}
        />
      );
    }

    case "referenceLibrary": {
      return <ReferenceLibraryView />;
    }

    case "characters": {
      return <CharacterLibraryView />;
    }

    case "style": {
      return <StyleLibraryView />;
    }

    case "face": {
      return <FaceLibraryView />;
    }

    case "costumes": {
      return <CostumeLibraryView />;
    }

    case "accessories": {
      return <AccessoryLibraryView />;
    }

    case "effects": {
      return <EffectsLibraryView />;
    }
    case "codefilm": {
      return <CodeFilmWorkspaceView />;
    }

    case "comfyui": {
      return <ComfyuiControl />;
    }

    case "settings": {
      return (
        <SettingsView
          fillHeight
          initialSection={settingsSection}
          onConsumeSection={onConsumeSettingsSection}
        />
      );
    }

    case "model-adapters": {
      return <ModelAdaptersView />;
    }

    case "model-test": {
      return (
        <ModelTestView
          onConsumeReprint={onConsumeModelTestRetry}
          pendingReprint={pendingModelTestRetry}
        />
      );
    }

    case "mode-contract": {
      return <ModeContractView />;
    }

    case "uiKit": {
      /* 与 settings 同形：页签里由本栈的 `h-full` 给出高度，控件总览自己那根
       * 滚动条才滚得起来（ISSUE #3798）。独立路由 `/ui-kit` 由页面套视口档。 */
      return <UIKitGalleryView />;
    }

    case "workflows": {
      return <WorkflowLibrary />;
    }

    case "console": {
      return <ConsoleView />;
    }

    default: {
      return null;
    }
  }
}

/**
 * 单个页签的容器（ISSUE #5343）—— memo 化后，切页签时只有「刚激活」与「刚
 * 切走」两页的 `isActive` / `openedAt` 会变，其余隐藏页的 props 逐项不变、
 * 整棵子树 bail out。旧版在 `tabs.map` 里现造每一页的元素，父级每次切页都
 * 重渲所有页签，藏在 `<Activity mode="hidden">` 里的重库（脸 / 服饰 / 装饰
 * 各约 492 个 DOM 节点）因此每切一次都做一遍 deferred 渲染，叠加 Chrome 对
 * `aria-hidden` 切换的无障碍树 / 布局重算，就是切页签的卡感来源。
 */
const ViewPane = memo(
  ({
    deps,
    isActive,
    openedAt,
    tab,
  }: {
    deps: ViewRenderDeps;
    isActive: boolean;
    openedAt: number | null;
    tab: ViewTab;
  }) => {
    const inner = isLazyView(tab.view) ? (
      <ViewOpenedAtContext.Provider value={openedAt}>
        {renderView(deps, tab)}
      </ViewOpenedAtContext.Provider>
    ) : (
      <ViewOpenedAtContext.Provider value={openedAt}>
        <ViewOpenReport view={tab.view}>{renderView(deps, tab)}</ViewOpenReport>
      </ViewOpenedAtContext.Provider>
    );
    /* 重视图非活跃降级（ISSUE #4677）：DOM 摘除、状态保留、隐藏期零渲染。 */
    const content = isHeavyView(tab.view) ? (
      <HeavyViewGate active={isActive}>{inner}</HeavyViewGate>
    ) : (
      inner
    );
    return (
      <div
        aria-hidden={!isActive}
        className={isActive ? "h-full" : "hidden h-full"}
        data-view={tab.view}
      >
        <ViewTabActiveProvider active={isActive}>{content}</ViewTabActiveProvider>
      </div>
    );
  },
);
ViewPane.displayName = "ViewPane";

export const WorkspaceViewStack = (props: WorkspaceViewStackProps) => {
  const {
    tabs,
    activeKey,
    activeView,
    recentProjects,
    onEnterProject,
    onExitProject,
    onNewProject,
    onOpenProject,
    onOpenCanvasProject,
    onNavigate,
    onShowAllProjects,
    onOpenComfyui,
    onOpenOnboarding,
    onOpenVideoQueue,
    onDeleteProject,
    settingsSection,
    onConsumeSettingsSection,
    onReprintToModelTest,
    onConsumeModelTestRetry,
    onRetryProjects,
    pendingModelTestRetry,
    projectsError,
    projectsLoading,
  } = props;
  /* 当前屏「打开时刻」的记账 —— 交给 `ViewOpenReport` 在内容挂载点多读一次，由它算出「内容真的出现」减去这一步的耗时。
   * 时刻与对应视图成对存放（同一视图的两个项目页签算同一屏）；计时刻意放在
   * effect 里：渲染期调用 `performance.now()` 属 React 的不纯调用，effect 里合规。 */
  const [opened, setOpened] = useState<{ at: number; view: WorkspaceView } | null>(null);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- 该处同步回写状态是受控派生的刻意写法，不送入渲染循环（规范 §8 边界）
    setOpened({ view: activeView, at: performance.now() });
  }, [activeView]);

  /* 懒加载分块的空闲预热：挂载即启动（幂等，StrictMode 双跑只排一次）。 */
  useEffect(() => {
    startLazyViewPrefetch();
  }, []);

  /* 传给 memo 子树的接线收成一份稳定对象：只有这些值真变了才让页签重渲。
   * 切页签时它们全不变 ⇒ 两个 active 状态变化的页签之外的子树全部 bail out。 */
  const deps = useMemo<ViewRenderDeps>(
    () => ({
      onConsumeModelTestRetry,
      onConsumeSettingsSection,
      onDeleteProject,
      onEnterProject,
      onExitProject,
      onNavigate,
      onNewProject,
      onOpenCanvasProject,
      onOpenComfyui,
      onOpenOnboarding,
      onOpenProject,
      onOpenVideoQueue,
      onReprintToModelTest,
      onRetryProjects,
      onShowAllProjects,
      pendingModelTestRetry,
      projectsError,
      projectsLoading,
      recentProjects,
      settingsSection,
    }),
    [
      onConsumeModelTestRetry,
      onConsumeSettingsSection,
      onDeleteProject,
      onEnterProject,
      onExitProject,
      onNavigate,
      onNewProject,
      onOpenCanvasProject,
      onOpenComfyui,
      onOpenOnboarding,
      onOpenProject,
      onOpenVideoQueue,
      onReprintToModelTest,
      onRetryProjects,
      onShowAllProjects,
      pendingModelTestRetry,
      projectsError,
      projectsLoading,
      recentProjects,
      settingsSection,
    ],
  );

  return (
    <ModelTestRetryProvider onRetry={onReprintToModelTest}>
      <AuroraBackgroundHost visible={activeView !== "home"}>
        {tabs.map((tab) => {
          /* 打开时刻逐页签计算：切页签时只有「刚激活」与「刚切走」两页的值会变，
           * 其余隐藏页的 value 逐字节不变，context 不向下传播。 */
          const openedAt = opened?.view === tab.view ? opened.at : null;
          return (
            <ViewPane
              deps={deps}
              isActive={tab.key === activeKey}
              key={tab.key}
              openedAt={openedAt}
              tab={tab}
            />
          );
        })}
      </AuroraBackgroundHost>
    </ModelTestRetryProvider>
  );
};
