"use client";

import { subscribeAppEvent } from "~/lib/app-events";
import { useMemo, useState, useCallback, useEffect } from "react";
import { VideoQueueModal, AppShell } from "~/components/studio/panels/index";
import { WORKSPACE_VIEWS, useWorkspaceTabs } from "~/components/studio/hooks/use-workspace-tabs";
import { useSidebarProjectsState } from "~/components/studio/hooks/use-sidebar-projects";
import { useRecentProjects } from "~/components/studio/hooks/use-recent-projects";
import { useWorkspaceOpenProjectEvent } from "~/components/studio/hooks/use-workspace-open-project-event";
import { useGenerationPauseState } from "~/components/studio/queue/hooks/use-generation-pause-state";
import { useOpenServerProject } from "~/components/studio/project-canvas/hooks/use-open-server-project";
import type { WorkspaceView } from "~/components/studio/panels/index";
import { WorkspaceViewStack } from "~/components/studio/canvas/WorkspaceViewStack";
import { globalNavItems, projectTabs } from "~/components/studio/panels/NavItems";
import { ShellTabs } from "~/components/studio/shell/ShellTabs";
import type { ModelTestRetryPayload } from "~/components/studio/history/history-detail-derive";
import {
  deleteProjectEverywhere,
  getActiveId,
  getProject,
  type CanvasProject,
} from "~/lib/project-canvas/canvas-store";
import { CreateProjectDialog } from "~/components/studio/panels/CreateProjectDialog";
import { OnboardingWizard } from "~/components/studio/onboarding/OnboardingWizard";

/* ── 工作区页面 —— Updream 风全屏编辑器 ── */

function useActiveProjectId() {
  // ── 当前活跃项目 id（项目闸门的判据）：来源 canvas-store 的 active 键，
  //    只在客户端可读，SSR 首帧为 null。订阅 store 变化事件保持同步。
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const refreshActiveProject = useCallback(() => {
    setActiveProjectId(getActiveId());
  }, []);
  useEffect(() => {
    // 首帧后同步一次活跃项目 id（getActiveId 只在客户端可读，SSR 为 null）；
    // 与本文件恢复视图处同一约定。订阅回调里的 setState 属合规的外部同步。
    // oxlint-disable-next-line react/set-state-in-effect -- 该处同步回写状态是受控派生的刻意写法，不送入渲染循环（规范 §8 边界）
    refreshActiveProject();
    /* 自动保存（save）不动 active-id，跳过：编辑期每 500ms
     * 一拍都来重设同一个值只会白打重渲染。 */
    return subscribeAppEvent("comfyapp:canvas-store-changed", (payload) => {
      if (payload.reason !== "save") {
        refreshActiveProject();
      }
    });
  }, [refreshActiveProject]);
  return { activeProjectId, refreshActiveProject };
}

function useWorkspaceNavigation() {
  // ── Layout state ──
  /* 页签状态、恢复/落盘、打开/选中/关闭都在 `useWorkspaceTabs`（§12.13：组件已经
     在函数长度阈值附近，按职责拆而不是在里面加注释分段）。 */
  const {
    tabs: viewTabs,
    activeKey: activeViewKey,
    viewMode,
    navigateTo,
    closeProjectTabs,
    selectTab: selectViewTab,
    closeTab: closeViewTabByKey,
  } = useWorkspaceTabs();

  /* 「请求切到某个视图」应用事件的唯一订阅侧（触发方是工坊右栏「资源库」卡，链路隔
   * WorkshopPipeline/WorkshopAside 两层，穿 props 不划算）。载荷按 `WORKSPACE_VIEWS` 收敛，
   * 未知 id 忽略；`section` 先落一次性 state，由设置视图消费后回调清空。 */
  const [pendingSettingsSection, setPendingSettingsSection] = useState<string | null>(null);
  const consumeSettingsSection = useCallback(() => {
    setPendingSettingsSection(null);
  }, []);
  useEffect(
    () =>
      subscribeAppEvent("workspace:navigate", ({ view, section }) => {
        const target = WORKSPACE_VIEWS.find((candidate) => candidate === view);
        if (!target) {
          return;
        }
        if (target === "settings" && section !== undefined && section !== "") {
          setPendingSettingsSection(section);
        }
        navigateTo(target);
      }),
    [navigateTo],
  );

  // ── 设置：一个视图，不是一个浮层 ──
  // 「去设置」的几处入口（侧栏、顶栏菜单、队列、首页算力卡）都切到 settings 视图。
  // 原先是 workspace 内的一层全屏浮层：它会盖住页签条，且「当前在设置里」这件事
  // 只存在于一个布尔值里 —— 既没有页签，也不能同时开着别处。
  const openSettings = useCallback(() => {
    navigateTo("settings");
  }, [navigateTo]);
  /* 队列屏离线时的出口：送到侧栏「ComfyUI」页（启动 / 关闭与运行状态都在那里，
   * ISSUE #1900）—— 不再送设置页，那一页只管路径。 */
  const openComfyui = useCallback(() => {
    navigateTo("comfyui");
  }, [navigateTo]);

  /* 传给 WorkspaceViewStack 的回调一律 useCallback 稳定（ISSUE #5343）：视图栈
   * 里每一屏的 renderView 都吃这些 props，现造的箭头每次父渲染换引用，会把
   * 所有已打开页签的 props 全刷一遍，与打开时刻 context 的变更叠加放大重渲。 */
  const exitProject = useCallback(() => {
    navigateTo("home");
  }, [navigateTo]);
  const handleNavSelect = useCallback(
    (id: WorkspaceView) => {
      navigateTo(id);
    },
    [navigateTo],
  );
  // HomePage "查看全部" → switch to the "项目" (works) tab.
  const handleShowAllProjects = useCallback(() => {
    navigateTo("works");
  }, [navigateTo]);

  return {
    viewTabs,
    activeViewKey,
    viewMode,
    navigateTo,
    closeProjectTabs,
    selectViewTab,
    closeViewTabByKey,
    pendingSettingsSection,
    consumeSettingsSection,
    openSettings,
    openComfyui,
    exitProject,
    handleNavSelect,
    handleShowAllProjects,
  };
}

function useWorkspaceDialogs(
  navigateTo: (view: WorkspaceView) => void,
  refreshActiveProject: () => void,
) {
  /* 新手引导：**只由首页按钮手动打开**，不做「首次进入自动弹」。
   * 弹窗本身还没做好，自动弹会把没准备好的人拦在第一屏；留一个入口让人自己点。 */
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const openOnboarding = useCallback(() => {
    setOnboardingOpen(true);
  }, []);
  const closeOnboarding = useCallback(() => {
    setOnboardingOpen(false);
  }, []);

  // ── 视频队列弹窗 ──
  const [videoQueueOpen, setVideoQueueOpen] = useState(false);

  /* 历史页「重试」的带参载荷（#4841）：一次性 state —— 折好后切到「测试模型」
   * 页签，由该视图落定后消费并回调清空。 */
  const [pendingModelTestRetry, setPendingModelTestRetry] = useState<ModelTestRetryPayload | null>(
    null,
  );
  const handleReprintToModelTest = useCallback(
    (payload: ModelTestRetryPayload) => {
      setPendingModelTestRetry(payload);
      navigateTo("model-test");
    },
    [navigateTo],
  );
  const consumeModelTestRetry = useCallback(() => {
    setPendingModelTestRetry(null);
  }, []);

  // ── 新建项目：先弹命名对话框，确认后再创建（ISSUE #4765）。
  //    统一入口（首页卡片、「所有项目」屏的新建、ProjectGate）都落到这里。侧栏那条
  //    已撤（ISSUE #6390：项目界面本身就有入口，重复）。
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const openCreateProject = useCallback(() => {
    // 统一「新建项目」入口：先弹命名对话框，**确认后再创建**。
    // 不再直接 createProject() 产生「未命名_N」行，也不再留本地草稿项目。
    setCreateProjectOpen(true);
  }, []);
  const closeCreateProject = useCallback(() => {
    setCreateProjectOpen(false);
  }, []);
  const handleProjectCreated = useCallback(
    (_project: CanvasProject) => {
      // 创建成功即收起对话框（否则连点会连建多个项目），再刷新读数落到项目主页。
      closeCreateProject();
      // createProject 内部已设为活跃；这里刷新读数并落到项目主页。
      refreshActiveProject();
      navigateTo("project");
    },
    [closeCreateProject, navigateTo, refreshActiveProject],
  );

  return {
    onboardingOpen,
    openOnboarding,
    closeOnboarding,
    videoQueueOpen,
    setVideoQueueOpen,
    pendingModelTestRetry,
    handleReprintToModelTest,
    consumeModelTestRetry,
    createProjectOpen,
    openCreateProject,
    closeCreateProject,
    handleProjectCreated,
  };
}

function useWorkspaceProjects(
  navigateTo: (view: WorkspaceView) => void,
  refreshActiveProject: () => void,
  closeProjectTabs: (projectId: string) => void,
) {
  /* 最近项目读「本地索引 ∪ 服务端」的并集（ISSUE #6155），与侧栏 /
   * 「所有项目」屏同一支取数：只读本地索引时，「服务端有一行、索引里没有」
   * 的项目会在首页落成「还没有项目」空态，而同屏侧栏却列着它。首读状态
   * （骨架 / 错误 / 重试）与事件订阅都收在 `useRecentProjects` 里。 */
  const {
    projects: recentProjects,
    loading: projectsLoading,
    error: projectsError,
    retry: retryProjects,
    dropProject,
  } = useRecentProjects();
  /* 侧栏里点开某个项目那一跳 —— 「服务端有、本机还没有副本」的行要先拉回本机，
   * 否则落点是闸门（ISSUE #1874，见 `useOpenServerProject`）。首页最近项目、
   * 「所有项目」屏与侧栏的打开动作现在都走这一条（先水合、再设活跃 + 落主页），
   * 三处同一支 —— 只看本地索引的旧路径会在服务端独有行上落空。 */
  const handleOpenServerProject = useOpenServerProject(navigateTo);
  /* 打开一个项目 —— 先把服务端那一行水合到本机，再设为活跃并落到**项目主页**。
   *
   * 此前落画布，于是「一进项目就是一张无限画布」，用户看不到这个项目做到哪了
   *（画布只表达节点图，不表达阶段 / 素材 / 成片）。主页是项目级视图的入口，
   * 想去画布再从左列表切一步。 */
  const handleOpenCanvasProject = useCallback(
    (id: string) => {
      void handleOpenServerProject(id);
    },
    [handleOpenServerProject],
  );
  /** 项目 id → 项目名（页签标题用「工坊·项目名」区分同一视图的多页）。 */
  const projectNameOf = useCallback(
    (projectId: string | null) =>
      projectId !== null && projectId !== ""
        ? (recentProjects.find((project) => project.id === projectId)?.name ?? null)
        : null,
    [recentProjects],
  );
  /* 侧栏「项目」分组列出的项目 —— 与「所有项目」那一屏同一支取数（并集，
   * 见 `useSidebarProjects`）。此前这里直接用 `recentProjects`，而它读的是
   * 本地索引：画布页没打开过就没有 `hydrateFromServer` 那次对账，于是
   * 「服务端有一行、索引里没有」的项目在侧栏**一条都不列**（ISSUE #1874）。 */
  const sidebarProjects = useSidebarProjectsState();
  /* 删除项目（项目页内左列表底部的危险入口）：本地 + 服务端一并删，并关掉
   * 该项目名下的页签 —— 当前页被关则按规则落回首页（ISSUE #4765）。 */
  const handleDeleteProject = useCallback(
    async (id: string): Promise<boolean> => {
      const ok = await deleteProjectEverywhere(id, getProject(id)?.name);
      if (!ok) {
        return false;
      }
      /* 乐观摘除 + 重读：事件漏发时首页「最近项目」也不会继续挂着已删项目
       * （#6039）。 */
      dropProject(id);
      closeProjectTabs(id);
      refreshActiveProject();
      return true;
    },
    [closeProjectTabs, dropProject, refreshActiveProject],
  );
  return {
    recentProjects,
    projectsLoading,
    projectsError,
    retryProjects,
    handleOpenServerProject,
    handleOpenCanvasProject,
    projectNameOf,
    sidebarProjects,
    handleDeleteProject,
  };
}

const WorkspacePage = () => {
  const nav = useWorkspaceNavigation();
  /* 侧栏「队列」行的暂停角标：由有 tRPC Provider 的本装配层取状态。 */
  const generationPaused = useGenerationPauseState();
  const activeProject = useActiveProjectId();
  const dialogs = useWorkspaceDialogs(nav.navigateTo, activeProject.refreshActiveProject);
  const projects = useWorkspaceProjects(
    nav.navigateTo,
    activeProject.refreshActiveProject,
    nav.closeProjectTabs,
  );

  const handleOpenProject = useCallback(
    (id: string) => {
      if (id === "new") {
        // 统一新建项目：先弹命名对话框，确认后再创建（与 handleNewProject 同一口）。
        dialogs.openCreateProject();
      } else {
        // 打开一个真实项目：先水合服务端行，再设活跃 + 落**项目主页**（与
        // handleOpenCanvasProject 同一在役落点）。曾经的「作品详情页（溯源 +
        // 执行日志）」是独立路由 /create/[id]，该路由已退役——
        // 项目自身的在役入口就是项目主页。
        void projects.handleOpenServerProject(id);
      }
    },
    [dialogs, projects],
  );

  const openServerProject = projects.handleOpenServerProject;
  useWorkspaceOpenProjectEvent(openServerProject);

  const openableViews = useMemo(
    () => [
      ...globalNavItems().map((item) => ({ view: item.id, label: item.label })),
      /* 一项目一页签（ISSUE #4765）：「+」菜单里项目只列「主页」这一页；
       * 画布 / 工坊 / 资源库 / 产出 / 成片改为项目页内左列表分区，不再各自成页。 */
      ...(activeProject.activeProjectId !== null && activeProject.activeProjectId !== ""
        ? projectTabs()
            .filter((item) => item.id === "project")
            .map((item) => ({ view: item.id, label: item.label }))
        : []),
    ],
    [activeProject.activeProjectId],
  );

  return (
    /* ShellTabs 只管「标题行 chrome」：页签切换器在侧栏「临时页签」组（ISSUE #4770），
       视图页签的读数与动作都由 AppShell 接；主应用内容与 iframe 页签内容的同列
       显隐切换也在 AppShell 的内容列（ISSUE #4898 —— 切换器不能随页签一起被藏）。 */
    <ShellTabs>
      <>
        {/* 日志/Toast Provider 与底部状态栏已全局挂载（根布局），此处不再重复包裹 */}
        {/* 侧栏 + 顶栏 + 主内容容器都归 `AppShell`（规范 §12.1 规划的壳层）。
            home 与其余视图共用同一套导航与工具条 —— 此前是「首页自带内联侧栏与
            顶栏 / 其余视图用 64px 自绘竖排导航条」两套形态，属历史遗留。 */}
        <AppShell
          active={nav.viewMode}
          activeProjectId={activeProject.activeProjectId}
          activeViewKey={nav.activeViewKey}
          generationPaused={generationPaused}
          onCloseViewTab={nav.closeViewTabByKey}
          onDeleteProject={projects.handleDeleteProject}
          onOpenProject={projects.handleOpenServerProject}
          onOpenSettings={nav.openSettings}
          onOpenView={nav.navigateTo}
          onSelect={nav.handleNavSelect}
          onSelectViewTab={nav.selectViewTab}
          onShowAllProjects={nav.handleShowAllProjects}
          openableViews={openableViews}
          projectNameOf={projects.projectNameOf}
          projects={projects.sidebarProjects.projects}
          projectsInfo={{
            loading: projects.sidebarProjects.loading,
            onRetry: projects.sidebarProjects.retry,
            serverOk: projects.sidebarProjects.serverOk,
            total: projects.sidebarProjects.total,
          }}
          viewTabs={nav.viewTabs}
        >
          {/* 常驻视图栈：打开的每一页都**保持挂载**，用 CSS 显隐切换 ——
              这就是页签的意义（切走不卸载、切回不重开）。实现在
              `WorkspaceViewStack`（那里有懒加载声明与逐屏渲染分支）。 */}
          <WorkspaceViewStack
            activeKey={nav.activeViewKey}
            activeView={nav.viewMode}
            onConsumeModelTestRetry={dialogs.consumeModelTestRetry}
            onConsumeSettingsSection={nav.consumeSettingsSection}
            onDeleteProject={projects.handleDeleteProject}
            onEnterProject={activeProject.refreshActiveProject}
            onExitProject={nav.exitProject}
            onNavigate={nav.handleNavSelect}
            onNewProject={dialogs.openCreateProject}
            onOpenCanvasProject={projects.handleOpenCanvasProject}
            onOpenComfyui={nav.openComfyui}
            onOpenOnboarding={dialogs.openOnboarding}
            onOpenProject={handleOpenProject}
            onOpenVideoQueue={() => {
              dialogs.setVideoQueueOpen(true);
            }}
            onReprintToModelTest={dialogs.handleReprintToModelTest}
            onRetryProjects={projects.retryProjects}
            onShowAllProjects={nav.handleShowAllProjects}
            pendingModelTestRetry={dialogs.pendingModelTestRetry}
            projectsError={projects.projectsError}
            projectsLoading={projects.projectsLoading}
            recentProjects={projects.recentProjects}
            settingsSection={nav.pendingSettingsSection}
            tabs={nav.viewTabs}
          />
        </AppShell>

        {/* 视频队列弹窗：两个视图分支此前各挂一份同构实例，合并为一处。 */}
        <VideoQueueModal
          onClose={() => {
            dialogs.setVideoQueueOpen(false);
          }}
          onOpenCreateVideo={() => {
            dialogs.setVideoQueueOpen(false);
            nav.navigateTo("workshop");
          }}
          onOpenTask={() => {
            dialogs.setVideoQueueOpen(false);
            // 任务详情弹层（HistoryDetailModal）挂在历史视图里 —— 详情入口以历史
            // 视图为准（曾经的独立路由 /create/[id] 已退役，#2422）。这里不直接
            // 开弹层：切到历史视图就是等价在役入口。
            nav.navigateTo("history");
          }}
          open={dialogs.videoQueueOpen}
        />

        {/* 新手引导（ISSUE #5881）：不自动弹，首页「新手指南」按钮打开。 */}
        <OnboardingWizard
          onClose={dialogs.closeOnboarding}
          onNewProject={dialogs.openCreateProject}
          open={dialogs.onboardingOpen}
        />

        {/* 新建项目：先命名、确认后再创建（ISSUE #4765）。
            条件挂载：每次打开都是一次全新挂载，名称从空开始（不靠 effect 复位）。 */}
        {dialogs.createProjectOpen ? (
          <CreateProjectDialog
            onClose={dialogs.closeCreateProject}
            onCreated={dialogs.handleProjectCreated}
          />
        ) : null}
      </>
    </ShellTabs>
  );
};
export default WorkspacePage;
