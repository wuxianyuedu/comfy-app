"use client";

// 项目主页 —— 进入项目后落在这里（不再直接上画布）。
// 项目此前没有门面：点开就是无限画布，而阶段/角色/镜头/成片/AI 自主成片进度散在三个视图里。
// 上半屏给状态，下半屏给「AI 自主成片」操纵台。分层（规范 17 §17.2）：逻辑 use-project-home，视图本文件
// + ProjectHomeStatus，复用 agent-run/RunControlBar。主页不复制画布/工坊/成片的功能 —— 只回答状态与入口，
// 两处都能编辑就会有两份真值。

import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { ProgressBar } from "~/components/ui/progress-bar";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer";
import { RunControlBar } from "~/components/agent-run/RunControlBar";
import type { WorkspaceView } from "../panels/NavItems";
import { ProjectHomeStatus } from "./ProjectHomeStatus";
import { ProjectPackageSection } from "./ProjectPackageSection";
import { SeriesOrganizer } from "./SeriesOrganizer";
import { useProjectHome, type ProjectHomeController } from "./hooks/use-project-home";
import { emitAppEvent } from "~/lib/app-events";
import { ProjectActivityPanel } from "./ProjectActivityPanel";

/** 一处「去这个视图继续」的入口。 */
type HomeEntry = {
  desc: string;
  id: WorkspaceView;
  label: string;
};

const ENTRIES: Array<HomeEntry> = [
  { id: "workshop", label: "全链路工坊", desc: "剧本 → 分镜 → 成片" },
  { id: "canvas", label: "画布", desc: "自由编排节点工作流" },
  { id: "outputs", label: "产出", desc: "看这个项目生成了什么" },
  { id: "film", label: "成片", desc: "时间线与合成" },
];

export type ProjectHomePageProps = {
  /** 外部注入的单一 controller（ProjectWorkspace 持有，避免同项目重复取数）。 */
  controller?: ProjectHomeController;
  /** 切到项目内的某个页签。 */
  onNavigate: (view: WorkspaceView) => void;
  /** 打开项目（导入项目包后的「打开项目」入口）。 */
  onOpenProject?: ((projectId: string) => void) | undefined;
  /** 当前项目 id（活跃项目）—— 供「系列归层」面板把本项目挂到某集。 */
  projectId?: string;
  /** 当前项目名（由 workspace 从本地项目索引读，主页不重复读一份）。 */
  projectName: string;
};

type ProjectHomeContentProps = Omit<ProjectHomePageProps, "controller"> & {
  controller: ProjectHomeController;
};

const ProjectHomeContent = ({
  controller,
  projectName,
  onNavigate,
  onOpenProject,
  projectId,
}: ProjectHomeContentProps) => {
  const { overview, headline, loading, error, refresh } = controller;
  /* 错误也是「没有可展示的数据」：计数与阶段都回到占位符，别把空项目的 0 当真读数。 */
  const pending = loading || error !== "";

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="flex flex-col gap-6 px-8 py-10"
      width="narrow"
    >
      {/* ── 项目标识 + 一句话进展 ─────────────────────────── */}
      <header className="flex flex-col gap-2">
        <Hint label={projectName}>
          <h1 className="u-title-page truncate">{projectName}</h1>
        </Hint>
        <p className="text-ink-muted text-sm">
          {loading ? "正在读取项目状态…" : error ? "项目状态暂时没读到" : headline}
        </p>
      </header>

      {error ? (
        <div
          className="border-destructive/30 bg-destructive/5 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2"
          role="alert"
        >
          <span className="text-destructive text-xs">{error}</span>
          <Button
            className="ml-auto"
            disabled={loading}
            onClick={() => {
              void refresh();
            }}
            size="xs"
            variant="outline"
          >
            重试
          </Button>
        </div>
      ) : null}

      {/* ── 总进度：一条，口径 = 六个完成阶段的等权平均 ────── */}
      <ProgressBar
        ariaLabel="项目整体完成度"
        label="项目进度"
        trackClassName="h-1.5"
        value={pending ? null : overview.progressPct}
      />

      {/* ── 状态卡：阶段条 + 唯一继续动作 + 计数 ───────────── */}
      <ProjectHomeStatus loading={pending} onNavigate={onNavigate} overview={overview} />

      {/* ── AI 自主成片：与工坊 / 画布同一份 run 的操纵台 ──── */}
      <section className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="u-title">AI 自主成片</h2>
          <span className="text-ink-faint text-xs">从剧本一路跑到合成，可随时叫停或逐步点头</span>
        </div>
        {/* 外层只留一个带圆角的容器；RunControlBar 走 embedded 档，去掉了自己的
            边框与重复标题（#5947：第三层容器 + 双标题是同一件事的两种写法）。 */}
        <div className="border-border bg-panel rounded-2xl border p-4">
          <RunControlBar embedded />
        </div>
      </section>

      {/* ── 其他入口：四张等权大卡降为紧凑次级链接 ─────────── */}
      <section className="flex flex-col gap-2">
        <h2 className="u-title">其他入口</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {ENTRIES.map((entry) => (
            <div className="flex items-baseline gap-1" key={entry.id}>
              <Button
                className="text-ink-muted hover:text-ink-strong px-1"
                onClick={() => {
                  onNavigate(entry.id);
                }}
                size="xs"
                variant="ghost"
              >
                {entry.label}
              </Button>
              <span className="text-ink-fainter text-2xs">{entry.desc}</span>
            </div>
          ))}
        </div>
      </section>

      {/* ── 最近活动：项目级活动流（概览主区域）────────────── */}
      <ProjectActivityPanel projectId={projectId} />

      {/* ── 评审包 / 项目包：FR-TM-02 ───────────────────── */}
      <ProjectPackageSection
        onOpenProject={
          onOpenProject ??
          ((openedProjectId) => {
            emitAppEvent("workspace:open-project", { projectId: openedProjectId });
          })
        }
        projectId={projectId}
      />

      {/* ── 系列归层：FR-SR-01/02（#2477）────────────────── */}
      <SeriesOrganizer projectId={projectId} />
    </DocumentFrame>
  );
};

const ProjectHomePageStandalone = (props: ProjectHomePageProps) => {
  const controller = useProjectHome(props.projectId);
  return <ProjectHomeContent {...props} controller={controller} />;
};

export const ProjectHomePage = (props: ProjectHomePageProps) => {
  if (props.controller !== undefined) {
    return <ProjectHomeContent {...props} controller={props.controller} />;
  }
  return <ProjectHomePageStandalone {...props} />;
};
