"use client";

// ── 「所有项目」屏（视图层，规范 17 §17.2 第③层）─────────────────────────
// 取数与删除都在 `works/hooks/use-works-gallery.ts`（§17.2 第②层），本文件只把它接成卡片网格 + 确认弹窗。
// ISSUE #4765 起**只显示服务端已有的项目**：不再列出本地还没同步上去的行（新建入口已改为
// 「先命名、确认后再创建」）。「仅服务端」标保留给「服务端有、本机还没有副本」的行。

import { Trash2 } from "lucide-react";

import { useToast } from "./ToastProvider";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { EmptyState } from "~/components/ui/empty-state";
import { TruncatedText } from "~/components/ui/truncated-text";
import { TimeAgo } from "~/components/ui/time-ago";
import { PageHeader } from "~/components/ui/page-header";
import type { ProjectOrigin } from "~/lib/project-canvas/canvas-store";
import { PROJECTS_ENTRY } from "./NavItems";
import { useWorksGallery } from "./works/hooks/use-works-gallery";
import { Hint } from "~/components/ui/hint";

/* 作品/视频项目卡**类别装饰色**——cyan 在这套 UI 里代表"视频/作品"类别
 * (与 `MaterialLibraryPanel KIND_STYLE.video` 蓝调装饰一脉相承)。是"这一
 * 类内容"的视觉身份,不是状态、也不是 info(信息态)——两者会互相消解。
 * §3.6.1 例外块。 */
// p71-allow:start 视频/作品类别装饰色——与素材库"视频"标签同族,不是状态语义
const WORKS_CATEGORY_ICON_BG = "bg-cyan-400/12 text-cyan-700 dark:text-cyan-400";
// p71-allow:end

/* 「这一行从哪来」的界面上那半句。`both` 不给值（正常行不标）；
 * `local` 不再出现 —— 本屏只列服务端已有的行（ISSUE #4765）。 */
const ORIGIN_BADGE: Partial<Record<ProjectOrigin, string>> = {
  server: "仅服务端",
};

const ORIGIN_HINT: Partial<Record<ProjectOrigin, string>> = {
  server: "服务端有这一行，本机没有副本 —— 打开时会自动拉回本机",
};

/** 卡片上那一行「画布体量」。 */
function bodySummary(nodeCount: number, edgeCount: number): string {
  return nodeCount > 0 ? `${nodeCount} 节点 · ${edgeCount} 连线` : "空画布";
}

export type WorksGalleryProps = {
  /** 打开一个项目（设为活跃 + 跳到项目主页）。 */
  onOpenCanvasProject?: (id: string) => void;
  /** 「新建创作」按钮触发 —— 项目页保留它作为跳到生成器的入口。 */
  onOpenTask?: (id: string) => void;
};

export function WorksGallery({ onOpenTask, onOpenCanvasProject }: WorksGalleryProps) {
  const toast = useToast();
  const controller = useWorksGallery(onOpenCanvasProject);
  const {
    projects,
    loading,
    serverOk,
    requestDelete,
    pendingDelete,
    cancelDelete,
    confirmDelete,
    deleting,
  } = controller;

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-8 sm:px-8 sm:pt-5 sm:pb-12"
      width="wide"
    >
      <PageHeader
        actions={
          <>
            <Button
              className="border-border text-ink-faint hover:text-ink-bright h-auto rounded-lg px-3 py-2"
              onClick={controller.refresh}
              variant="outline"
            >
              ↻ 刷新
            </Button>
            <Button
              className="h-auto rounded-lg px-4 py-2"
              onClick={() => onOpenTask?.("new")}
              variant="primary-solid"
            >
              新建创作
            </Button>
          </>
        }
        className="mb-8"
        /* 「服务端」这三个字要**视觉强调**，不是字面量星号：JSX 文本节点不解析 Markdown，裸写星号会原样印到界面上（ISSUE #1522 收尾时撞到的排版 bug）。
           词边界也不能交给缩进：JSX 把换行处空白当内容渲染，中文句又不该有词间空格 —— 外层文本与 `<span>` 之间不留空白、也不把词切开，渲染出来才是「列表以服务端为准」。 */
        description={
          <>
            画布项目，按时间倒序排列。列表以
            <span className="text-ink-bright font-medium">服务端</span>
            为准，只显示已同步到服务端的项目。
          </>
        }
        extra={
          !loading && !serverOk ? (
            /* 拉不到服务端那份时明说这一屏此刻是什么：不说的话，「服务端有行、
              这里看不见」与「本来就没有」在界面上长得一模一样（ISSUE #1522）。 */
            <p className="text-warning-strong mt-1 text-xs">
              服务端列表这一轮没拉到，下面只列出本机已有的项目；刷新可重试。
            </p>
          ) : null
        }
        title={`所有${PROJECTS_ENTRY.label}`}
      />

      {loading ? (
        /* 与真实内容同形的骨架：同 `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4` 卡片网格，不用居中灰字。 */
        <section aria-label="加载项目列表" className="mb-10" role="status">
          <div className="mb-4 flex items-baseline justify-between">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-12" />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                className="border-border-subtle bg-card rounded-2xl border p-3.5"
                key={`skeleton-${i}`}
              >
                <Skeleton className="size-10 shrink-0 rounded-xl" />
                <Skeleton className="mt-2 h-4 w-3/4" />
                <Skeleton className="mt-2 h-3 w-full" />
                <Skeleton className="mt-1.5 h-3 w-2/3" />
              </div>
            ))}
          </div>
        </section>
      ) : projects.length > 0 ? (
        <section className="mb-10">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-ink-strong text-sm font-semibold">
              画布项目{" "}
              <span className="text-ink-fainter ml-1 text-xs font-normal">({projects.length})</span>
            </h2>
            <span className="text-ink-fainter text-2xs">可继续编辑</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {projects.map((project) => {
              const nodeCount = project.nodes.length;
              const edgeCount = project.edges.length;
              const badge = ORIGIN_BADGE[project.origin];
              const hint = ORIGIN_HINT[project.origin];
              const displayName = project.name || "未命名项目";
              return (
                <div
                  className="group border-border-subtle bg-card relative rounded-2xl border transition-[border-color,background-color] hover:border-cyan-400/25 hover:bg-cyan-400/4"
                  key={project.id}
                >
                  <Button
                    className="flex h-auto w-full items-start gap-3 rounded-2xl p-3.5 text-left font-normal"
                    onClick={() => {
                      controller.openProject(project.id);
                    }}
                    variant="ghost"
                  >
                    <div
                      className={`mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl ${WORKS_CATEGORY_ICON_BG}`}
                    >
                      <svg
                        fill="none"
                        height="16"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                        width="16"
                      >
                        <rect height="18" rx="2" width="18" x="3" y="3" />
                        <path d="M3 9h18M9 21V9" />
                        <circle cx="15" cy="15" r="2" />
                      </svg>
                    </div>
                    <div className="min-w-0 flex-1">
                      {/* 标题要让出右上角那颗悬停删除按钮的宽度。
                          删除按钮是**绝对定位**的，不参与 flex 分配 —— 标题若
                          铺满整行，长名字会径直压到「删除」两个字底下（用户看到
                          的是两段字叠在一起）。`pr-*` 在这里是给它的**让位**，
                          不是内边距：宽度不够时标题先截断，按钮始终完整。 */}
                      <TruncatedText className="text-ink-bright group-hover:text-ink truncate pr-12 text-sm font-medium">
                        {displayName}
                      </TruncatedText>
                      <TruncatedText className="text-ink-muted text-2xs mt-1 truncate">
                        {bodySummary(nodeCount, edgeCount)}
                      </TruncatedText>
                      <p className="text-ink-fainter text-2xs mt-0.5">
                        <TimeAgo fallback="刚刚修改" suffix="修改" value={project.updatedAt} />
                      </p>
                    </div>
                  </Button>

                  {/* 出处标：只给「只在一侧」的行。`both` 是正常行，标出来是噪声。 */}
                  {badge !== undefined && badge !== "" && (
                    <Hint label={hint}>
                      <span className="text-ink-fainter border-border-subtle bg-surface-2 text-3xs absolute bottom-2.5 left-3.5 rounded-md border px-1.5 py-0.5">
                        {badge}
                      </span>
                    </Hint>
                  )}

                  {/* 逐卡片删除：仅悬停显示，右上角。
                       阻断冒泡，好让父级卡片打开按钮不触发。
                       带不透明底 + `z-base`（规范 16 §16.2.5 刻度表里「卡片内
                       遮罩」那一档）：标题靠 `pr-12` 让位是**主**防线，这里是
                       **兜底** —— 万一别的文案更宽，按钮也不会被字透出来。 */}
                  <Button
                    aria-label={`删除项目「${displayName}」`}
                    className="text-ink-muted hover:bg-danger/15 hover:text-danger-strong text-2xs bg-card z-base absolute top-2 right-2 h-auto gap-1 rounded-md px-1.5 py-1 whitespace-nowrap opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={(event) => {
                      event.stopPropagation();
                      requestDelete(project.id);
                    }}
                    size="xs"
                    variant="ghost"
                  >
                    <Trash2 data-icon="inline-start" size={12} />
                    <span>删除</span>
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section>
          <EmptyState
            description="点击右上角「新建创作」开始你的第一个工作流，或者在工作流库载入模板。"
            icon={
              <span
                className={`flex size-14 items-center justify-center rounded-2xl ${WORKS_CATEGORY_ICON_BG}`}
              >
                <svg
                  aria-hidden
                  fill="none"
                  height="22"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                  width="22"
                >
                  <rect height="18" rx="2" width="18" x="3" y="3" />
                  <path d="M3 9h18M9 21V9" />
                  <circle cx="15" cy="15" r="2" />
                </svg>
              </span>
            }
            minHeightClass="min-h-90"
            title="还没有画布项目"
          />
        </section>
      )}

      {/* ── 删除确认 ─────────────────────────────────────
          文案按出处分叉：删「仅服务端」那一行动的是**服务端**的副本（本机没有
          可回退的东西），而删正常行两边一起动 —— 说成同一句会让用户在删完一个
          别处的画布之后才知道删的是什么。 */}
      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="删除项目"
        danger
        description={
          pendingDelete
            ? pendingDelete.origin === "server"
              ? /* #4737：删除会级联清掉项目的生成任务、成片与工坊内容（库行 +
                 * 磁盘产物）—— 破坏面变大后让用户先知情，不删完才发现。 */
                `即将从服务端永久删除「${pendingDelete.name || "未命名项目"}」。\n本机没有它的副本，删除后无法恢复。\n该项目的生成任务、成片与工坊内容（含磁盘产物）也将一并删除。`
              : `即将永久删除「${pendingDelete.name || "未命名项目"}」。\n该操作不可撤销，画布内的节点与连线将一并丢失。\n该项目的生成任务、成片与工坊内容（含磁盘产物）也将一并删除。`
            : ""
        }
        onClose={cancelDelete}
        onConfirm={() => {
          void confirmDelete().then((name) => {
            if (name !== null && name !== "") {
              toast.success(`已删除项目「${name}」`);
            }
          });
        }}
        open={pendingDelete !== null}
        pending={deleting}
        title={pendingDelete?.origin === "server" ? "删除服务端上的这条项目？" : "删除此画布项目？"}
      />
    </DocumentFrame>
  );
}
