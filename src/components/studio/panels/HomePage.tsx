"use client";

import React from "react";
import { Activity, Image as ImageIcon, LayoutTemplate, Plus, Video } from "lucide-react";
import { Button } from "~/components/ui/button";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { TruncatedText } from "~/components/ui/truncated-text";
import { EmptyState } from "~/components/ui/empty-state";
import { DocumentFrame } from "../shell/ViewContainer.tsx";
import type { RecentProject } from "../hooks/use-recent-projects.ts";

export type { RecentProject } from "../hooks/use-recent-projects.ts";

/* ── 首页 —— Updream 风全屏仪表盘（对齐 Ardot） ─
  深色主题首页：左侧栏导航（72px）+ 顶栏；内容只有一块「最近项目」区（继续大卡 + 小卡栅格 + 新建入口）。
  快捷入口四联卡、「本机算力」与「模型概览」两张状态卡已撤（#5418）：首页要回答的只有「接着做哪个项目 / 起一个新的」，
  那五块各自都有稳定的常驻入口（侧栏 / 底部状态栏 / 模型库），摆在首页只是重复。
  对齐 Ardot 设计规范：深色极光（#0a0a0f）+ 紫 #8B5CF6 强调。
*/

/* 卡片类型徽标文案与图标 */
/* 项目类别色 + 图标。色值仍是 hex，但**只作为内联 style，不走 Tailwind 任意值类**：JIT 扫不到 `bg-[${cfg.color}/15]` 这种运行时模板（此前那条写法从没生效，图标方块一直无底色）；透明档交给 `color-mix`（`kindTint`），不必再手写一份透明色。
 * 色值本身属规范 03 §3.6.1 的**类型色例外**（与 `lib/project-canvas/canvas-types.ts` 的 `NODE_META.color` 同构），已在 `scripts/gates/check-theme-colors.cjs` 的 `EXEMPT_TABLES` 登记。 */
type KindConfig = { color: string; icon: React.ReactNode; label: string };

const KIND_CONFIG: Record<"canvas" | "generation" | "workflow" | "video", KindConfig> = {
  canvas: {
    label: "画布",
    color: "#22d3ee",
    icon: <LayoutTemplate size={16} />,
  },
  generation: {
    label: "生成",
    color: "#a78bfa",
    icon: <ImageIcon size={16} />,
  },
  workflow: {
    label: "工作流",
    color: "#34d399",
    icon: <Activity size={16} />,
  },
  video: {
    label: "视频",
    color: "#fbbf24",
    icon: <Video size={16} />,
  },
};

/** 类别键的运行时判据：`KIND_CONFIG` 的自有键就是全部合法类别。 */
function isKindKey(key: string): key is keyof typeof KIND_CONFIG {
  return Object.hasOwn(KIND_CONFIG, key);
}

/** 按项目 kind 取展示配置。`proj.kind` 是宽字符串（旧行可能为空 / 未知），
 *  故此处收口「未知 / 缺省 → 生成」这一条判据，返回**非空**配置——调用点不再
 *  各自 `KIND_CONFIG[... ]!`（`Record<string,T>` 的查表在 noUncheckedIndexedAccess
 *  下恒为 `T|undefined`，逼出一串 `!`）。 */
function kindConfigOf(kind: string | null | undefined): KindConfig {
  const key = kind ?? "generation";
  return isKindKey(key) ? KIND_CONFIG[key] : KIND_CONFIG.generation;
}

/** 把类别色按给定透明度档降为背景（`color-mix` 现取，不硬编码透明色）。 */
function kindTint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/* 类别徽标共享形态（#6179）：10px 文字此前用**类型色**写在 `kindTint(color,15)` 浅色底上，
 * 浅色档对比度只有 1.54:1（`#22d3ee` on `#d7f2f8`，应 ≥4.5:1，axe P0）。规范 03 §3.6.1「类型色例外」
 * 只豁免「不得改用 token」，**不解决浅色底可读性**。
 * 修法（issue 建议的 `text-ink-strong` 浅色档可读规则）：
 * - **浅色档**徽标文字走 `text-ink-strong`（`--color-ink-strong` light `#3f3f46`）；
 * - **暗色档保持现状**：`dark:[color:var(--kind-color)]` 还原 `cfg.color` 类型色文字；
 * - 类型色**不删**：icon 仍 `color: cfg.color`、载体底 `kindTint(15)`、ring `kindTint(30)` 不变；
 * - `KIND_CONFIG` 类型色表不动、`EXEMPT_TABLES` 不动；`--kind-color` 只供 dark 文字还原。
 * 两处徽标（大卡 + 小卡）共用，防孪生（§12.12）。 */
const kindBadgeClass =
  "text-3xs shrink-0 rounded-md px-1.5 py-0.5 font-medium ring-1 ring-inset text-ink-strong dark:[color:var(--kind-color)]";

function kindBadgeStyle(color: string): React.CSSProperties {
  return {
    backgroundColor: kindTint(color, 15),
    /* SAFETY: 类型断言已复核 */
    ["--kind-color" as string]: color,
    /* SAFETY: 类型断言已复核 */
    ["--tw-ring-color" as string]: kindTint(color, 30),
  };
}

/**
 * 「继续最近项目」大卡 —— 最近动过的那一个，给一整个位置。小卡栅格回答「我有哪些项目」，而回到首页的人第一句通常是「我上次做到哪儿了」：前者要扫，后者要一键回去。
 * 刻意留在本文件内：它要用 `KIND_CONFIG` / `kindConfigOf` / `kindTint` 这份类别色表（已按 §3.6.1 在 `check-theme-colors` 登记），搬出去要么把内部表导出、要么再抄一份色表 —— 两条都是 §12.12 的孪生对。
 */
const ResumeProjectCard = ({
  proj,
  onOpen,
}: {
  onOpen: (proj: RecentProject) => void;
  proj: RecentProject;
}) => {
  const cfg = kindConfigOf(proj.kind);
  const thumbs = (proj.thumbnails ?? []).slice(0, 3);
  return (
    <Button
      aria-description="继续编辑"
      className="group border-border bg-surface-1 hover:border-border-strong hover:bg-surface-2 mt-6 flex h-auto w-full items-stretch gap-4 rounded-xl border p-4 text-left font-normal active:scale-[0.995]"
      onClick={() => {
        onOpen(proj);
      }}
      variant="ghost"
    >
      {/* 左：缩略图条；一张图都没有时落回类别图标块（不留空洞） */}
      <div className="flex w-42 shrink-0 gap-1.5 overflow-hidden rounded-xl">
        {thumbs.length > 0 ? (
          thumbs.map((thumb, i) => (
            <MediaThumbnail
              alt=""
              className="ring-border-strong size-full min-w-0 rounded-xl object-cover ring-1"
              key={`${proj.id}-resume-thumb-${i}`}
              src={thumb}
            />
          ))
        ) : (
          <div
            className="flex size-full items-center justify-center rounded-xl"
            style={{
              backgroundColor: kindTint(cfg.color, 15),
              color: cfg.color,
            }}
          >
            {cfg.icon}
          </div>
        )}
      </div>

      {/* 右：类别 + 名字 + 副信息 + 更新时间 */}
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
        <div className="flex items-center gap-2">
          <span className={kindBadgeClass} style={kindBadgeStyle(cfg.color)}>
            {cfg.label}
          </span>
          <TruncatedText className="text-ink-bright group-hover:text-ink min-w-0 flex-1 truncate text-sm font-semibold transition-colors">
            {proj.name}
          </TruncatedText>
        </div>
        <div className="text-ink-fainter flex items-center gap-2 text-xs">
          {proj.subtitle !== undefined && proj.subtitle !== "" && (
            <TruncatedText className="min-w-0 truncate">{proj.subtitle}</TruncatedText>
          )}
          {/* 「最近动过」这个措辞是刻意的：`updatedAt` 由上层给成什么口径，
              这里不许再加工成一个更精确的假象。 */}
          <span className="shrink-0">最近动过 · {proj.updatedAt}</span>
        </div>
      </div>
    </Button>
  );
};

export type HomePageProps = {
  onNewProject?: () => void;
  /** 打开一个画布项目（设为活跃 + 跳到项目主页）。 */
  onOpenCanvasProject?: (id: string) => void;
  /** 空态次入口：去历史页；未接线时不渲染该按钮。 */
  onOpenHistory?: () => void;
  /** 手动重开新手引导（ISSUE #5881）：自动弹窗已下线，只剩这个按钮入口。 */
  onOpenOnboarding?: () => void;
  onOpenProject?: (id: string) => void;
  /** 错误态的重试出口。 */
  onRetryProjects?: () => void;
  /** 切到「项目」（works）视图，看全部项目 */
  onShowAllProjects?: () => void;
  /** 项目列表读取失败的可读原因（空数据时显示错误态与重试）。 */
  projectsError?: string | null;
  /** 项目列表首次读取中（只在该状态显示带可访问名的骨架）。 */
  projectsLoading?: boolean;
  recentProjects?: Array<RecentProject>;
};

export const HomePage = ({
  onNewProject,
  onOpenHistory,
  onOpenOnboarding,
  projectsError = null,
  projectsLoading = false,
  onRetryProjects,
  recentProjects = [],
  onOpenProject,
  onOpenCanvasProject,
  onShowAllProjects,
}: HomePageProps) => {
  /**
   * 打开一个最近项目 —— 一律落到项目主页。「其余走 /create/{id}」这条岔路随独立详情路由一起退役（#2422）：最近项目的 kind 恒为 "canvas"（Task.type 不收画布项目），非 canvas 分支现在也落在项目主页 —— 两条回调只是历史分工，在役落点已经并轨。
   * 收成一处是因为有两个入口会用这条规则（「继续最近项目」大卡与小卡栅格）：此前内联在小卡的 onClick 里，大卡复用就得再抄一遍 —— 而两个入口对同一个项目做出不同行为，是最难被发现的一类漂移。
   */
  const openRecent = (proj: RecentProject) =>
    proj.kind === "canvas" ? onOpenCanvasProject?.(proj.id) : onOpenProject?.(proj.id);

  /* 取一次交给渲染处：`recentProjects[0]` 在 noUncheckedIndexedAccess 下是
     `T | undefined`，与其在 JSX 里再判一遍，不如在这里落个名字。 */
  const resumeProject: RecentProject | undefined = recentProjects[0];

  return (
    <DocumentFrame
      backdrop={
        /* ── 顶部渐隐带（替代原先两团极光光斑）────────────────────
           换掉不是审美偏好：那两团是 `mix-blend-screen` + 饱和色、**没有浅色回落**（浅色主题下右上角糊成一块粉，而首页是浅色态最常落的屏）；且首页内容一屏只有一块项目区，装饰性光斑压低内容可读性。
           新做法不给颜色、只给纵深（surface → canvas 单向渐隐），深浅两态同一份令牌。 */
        <div
          aria-hidden
          className="from-surface-1 pointer-events-none absolute inset-x-0 top-0 h-56 bg-linear-to-b to-transparent"
        />
      }
      /* `pt-10`：上沿现在直接是「最近项目」区，64px 的顶留白在整条内容列之上
        等于又加回半块欢迎区。 */
      className="flex min-h-full flex-col px-10 pt-10 pb-16"
      width="narrow"
    >
      {/* ── 主内容区 ────────────────────────
          侧栏与顶栏由 `AppShell` 统一提供（壳负责「导航 + 工具条 + 滚动容器」，首页只管自己的内容）。 */}
      {/* ── 最近项目 ── */}
      <section
        className={recentProjects.length === 0 ? "flex flex-1 flex-col justify-center" : undefined}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-ink-field text-lg font-semibold">最近项目</h2>
          <div className="flex items-center gap-3">
            {/* 新手引导的**唯一**入口（ISSUE #5881）：弹窗不再自动弹，只从这里手动打开。 */}
            {onOpenOnboarding !== undefined && (
              <Button
                className="text-ink-faint hover:text-ink-strong"
                onClick={onOpenOnboarding}
                size="xs"
                variant="link"
              >
                新手指南
              </Button>
            )}
            <Button
              className="text-ink-faint hover:text-ink-strong"
              onClick={() => onShowAllProjects?.()}
              size="xs"
              variant="link"
            >
              查看全部 →
            </Button>
          </div>
        </div>

        {/* 第一个项目由大卡占位 —— 同一条项目不该在页面上出现两次，
                  所以下面的栅格从第二个开始取。 */}
        {resumeProject && <ResumeProjectCard onOpen={openRecent} proj={resumeProject} />}

        {projectsLoading && recentProjects.length === 0 ? (
          /* 加载中才摆骨架：空数据 / 失败各有自己的状态与出口（#5809）。 */
          <div aria-label="正在加载项目" className="mt-3 grid grid-cols-2 gap-3" role="status">
            {[1, 2, 3].map((index) => {
              /* SAFETY: 类型断言已复核 */
              const kinds = ["canvas", "generation", "workflow"] as const;
              const cfg = kindConfigOf(kinds[index - 1]);
              return (
                <div
                  className="border-border bg-surface-1 flex items-start gap-3 rounded-lg border p-3.5 opacity-60"
                  key={kinds[index - 1]}
                >
                  <div
                    className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl"
                    style={{
                      backgroundColor: kindTint(cfg.color, 12),
                      color: cfg.color,
                    }}
                  >
                    {cfg.icon}
                  </div>
                  <div className="flex-1">
                    <div className="bg-border-strong h-3.5 w-3/4 rounded" />
                    <div className="bg-border mt-2 h-3 w-1/2 rounded" />
                    <div className="bg-border mt-2.5 size-10 rounded-lg" />
                  </div>
                </div>
              );
            })}
          </div>
        ) : projectsError !== null && recentProjects.length === 0 ? (
          <EmptyState
            action={
              <Button onClick={onRetryProjects} size="sm" variant="outline">
                重试
              </Button>
            }
            className="mt-6"
            description={projectsError}
            title="项目加载失败"
            variant="error"
          />
        ) : recentProjects.length === 0 ? (
          <EmptyState
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={onNewProject} size="sm">
                  <Plus data-icon="inline-start" size={14} />
                  新建项目
                </Button>
                {onShowAllProjects !== undefined && (
                  <Button onClick={onShowAllProjects} size="sm" variant="outline">
                    查看全部项目
                  </Button>
                )}
                {onOpenHistory !== undefined && (
                  <Button onClick={onOpenHistory} size="sm" variant="ghost">
                    去历史
                  </Button>
                )}
              </div>
            }
            className="mt-6 w-full"
            description="新建一个画布项目开始创作；已有生成结果也可以去历史页查看。"
            icon={<LayoutTemplate className="size-7" />}
            minHeightClass="min-h-80"
            title="还没有项目"
          />
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-3">
            {/* 新建项目卡片 —— 画布风入口 */}
            <Button
              className="group border-border bg-surface-1 hover:bg-info/5 flex h-auto flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed py-7 font-normal active:scale-[0.98]"

              onClick={onNewProject}
              variant="ghost"
            >
              <div className="text-info-strong/70 group-hover:text-info-strong flex size-7 items-center justify-center rounded-xl transition-colors">
                <Plus size={24} />
              </div>
              <span className="text-ink-muted group-hover:text-info-strong text-xs font-medium transition-colors">
                新建项目
              </span>
            </Button>

            {/* 最近项目卡片 —— 画布 / 项目风（大卡占第一条，这里从第二条开始） */}
            {recentProjects.slice(1, 4).map((proj) => {
              const cfg = kindConfigOf(proj.kind);
              return (
                <Button
                  className="group border-border bg-surface-1 hover:border-border-strong hover:bg-surface-2 flex h-auto items-start gap-3 rounded-lg border p-3.5 text-left font-normal active:scale-[0.98]"
                  key={proj.id}
                  onClick={() => {
                    openRecent(proj);
                  }}
                  variant="ghost"
                >
                  {/* Kind icon */}
                  <div
                    className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors"
                    style={{
                      backgroundColor: kindTint(cfg.color, 15),
                      color: cfg.color,
                    }}
                  >
                    {cfg.icon}
                  </div>

                  {/* Info */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <TruncatedText className="text-ink-bright group-hover:text-ink truncate text-sm font-medium transition-colors">
                        {proj.name}
                      </TruncatedText>
                      <span className={kindBadgeClass} style={kindBadgeStyle(cfg.color)}>
                        {cfg.label}
                      </span>
                    </div>
                    <div className="text-ink-fainter text-2xs mt-1 flex items-center gap-2">
                      {proj.subtitle !== undefined && proj.subtitle !== "" && (
                        <span>{proj.subtitle}</span>
                      )}
                      <span className="shrink-0">{proj.updatedAt}</span>
                    </div>

                    {/* 迷你缩略图条（如果有） */}
                    {proj.thumbnails && proj.thumbnails.length > 0 && (
                      <div className="mt-2.5 flex gap-1 overflow-hidden">
                        {proj.thumbnails.slice(0, 3).map((thumb, ti) => (
                          <MediaThumbnail
                            alt=""
                            className="ring-border-strong size-10 shrink-0 rounded-lg object-cover ring-1"
                            key={ti}
                            src={thumb}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </Button>
              );
            })}
          </div>
        )}
      </section>
    </DocumentFrame>
  );
};
