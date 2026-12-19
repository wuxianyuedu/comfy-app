"use client";

import { useCallback, useState } from "react";

import { AuroraGlow } from "~/components/ui/aurora-background";
import { StatusDot } from "~/components/ui/status-dot";
import { ShotReviewDialog } from "~/components/agent-run/ShotReviewDialog";
import { requestProjectSection } from "./project-workspace/project-sections";
import { useComfyReadiness } from "./hooks/use-comfy-readiness";
import { useFilmStudio } from "./hooks/use-film-studio";
import { MOCK_SHOTS, type ShotListItem } from "./film-studio-config";
import { FilmStudioTopBar } from "./FilmStudioTopBar";
import { FilmStudioShotListPanel } from "./FilmStudioShotListPanel";
import { FilmStudioPreviewPanel } from "./FilmStudioPreviewPanel";
import { FilmStudioTimeline } from "./FilmStudioTimeline";
import { FilmStudioPropertyPanel } from "./FilmStudioPropertyPanel";

/* ── 影片工坊 —— Updream 风视频剪辑器（对齐 Ardot） ─
 深色主题的**时间线**视频剪辑工坊：深色极光（#0a0a0f）+ 紫 #8B5CF6 强调；渲染在 WorkspaceNav 父壳内部
 （侧栏由外部提供）。壳内布局：顶部工具栏 / 左镜头列表(260px) / 中预览画布 16:9 + 时间线 / 右属性面板(280px) / 底部状态栏。 */

/**
 * 成片工作室 —— 视图层（规范 17 §17.2 第③层）。成片流程、轮询与 BGM 上传在 hooks/use-film-studio.ts
 * + lib/film/bgm-client.ts，常量与类型在 film-studio-config.ts。本文件只做渲染与上抛事件，对外导出名
 * 与组件签名保持不变（消费方 app/workspace/page.tsx 零改动）。视觉区域拆在同目录（本组件只持有时间轴本地状态与组合）。
 */
export const FilmStudio = () => {
  const c = useFilmStudio();
  const readiness = useComfyReadiness();

  /* ── 时间轴编辑器状态：纯视觉、无网络副作用，故留在视图层 ── */
  const [shots, setShots] = useState<Array<ShotListItem>>(MOCK_SHOTS);
  const [selectedShotId, setSelectedShotId] = useState<string>("shot-1");
  /* 当前要评审的镜头（非空即打开评审弹窗）。评审走 AI 文本质检，不合格可抽卡 / 改提示词重生成。 */
  const [reviewShot, setReviewShot] = useState<ShotListItem | null>(null);

  /* 项目来源 → 左栏显示该项目真实镜头；来源为项目但一条镜头都没有时左栏给空态，
   * **不再回落 MOCK_SHOTS**（#6100）。剧本来源仍走样例时间轴（逐行标「示例」）。 */
  const isProjectSource = c.shotSource === "project";
  const listShots = isProjectSource ? c.projectShots : shots;
  /* 三档兜底：选中的 → 当前列表首项 → 样例的首项（列表可能被删空，
   * `MOCK_SHOTS` 是常量、必有首项）。 */
  const selectedShot =
    listShots.find((shot) => shot.id === selectedShotId) ??
    listShots.at(0) ??
    shots.find((shot) => shot.id === selectedShotId) ??
    shots.at(0) ??
    MOCK_SHOTS[0];

  const handleSelectShot = useCallback((id: string) => {
    setSelectedShotId(id);
    setShots((prev) => prev.map((shot) => ({ ...shot, selected: shot.id === id })));
  }, []);

  const handleAddShot = useCallback(() => {
    const newId = `shot-${Date.now()}`;
    const newShot: ShotListItem = {
      id: newId,
      name: `镜头 ${shots.length + 1}`,
      duration: "00:03.0",
      mode: "img2video",
      status: "IDLE",
    };
    setShots((prev) => [...prev.map((shot) => ({ ...shot, selected: false })), newShot]);
    setSelectedShotId(newId);
  }, [shots.length]);

  /* 空态出口：把项目页切到工坊的「镜头生图」分区（项目页容器订阅 project:section）。 */
  const handleGoToShots = useCallback(() => {
    const projectId = c.activeProjectId;
    if (projectId !== null && projectId !== "") {
      requestProjectSection(projectId, "shots");
    }
  }, [c.activeProjectId]);

  const comfyLabel = readiness.connecting
    ? "ComfyUI 连接中"
    : readiness.online
      ? "ComfyUI 在线"
      : "ComfyUI 未连接";
  const canProduce = readiness.online && c.videoWorkflowId !== "" && c.ffmpegAvailable;
  const statusDot = readiness.connecting
    ? "probing"
    : readiness.online
      ? canProduce
        ? "up"
        : "busy"
      : "down";
  const statusText = [
    comfyLabel,
    c.videoWorkflowId === "" ? "未选择视频工作流" : "视频工作流已选择",
    c.ffmpegAvailable ? "ffmpeg 可用" : "未检测到 ffmpeg",
    ...(c.running ? ["成片生成中"] : []),
  ].join(" · ");

  /* ── Render ── */
  return (
    <div
      className="bg-canvas flex h-full w-full flex-col overflow-hidden"
      style={{ fontFamily: "var(--font-sans)" }}
    >
      {/* ── 极光背景光斑 ───────────────── */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <AuroraGlow
          alpha={0.42}
          className="top-[-20%] right-[-10%] h-[70%] w-[55%] opacity-10 mix-blend-normal dark:opacity-50 dark:mix-blend-screen"
          tone="violet"
        />
        <AuroraGlow
          alpha={0.28}
          className="bottom-[15%] left-[-15%] h-[55%] w-[45%] opacity-10 mix-blend-normal dark:opacity-50 dark:mix-blend-screen"
          tone="cyan"
        />
      </div>

      {/* ── Top Toolbar ─────────────────────────────── */}
      <FilmStudioTopBar c={c} />

      {/* ── 三栏主体 ───────────────────────── */}
      <div className="z-base relative flex min-h-0 flex-1 overflow-hidden">
        {/* ═══ 左：镜头列表面板（260px） ═══ */}
        <FilmStudioShotListPanel
          c={c}
          isProjectSource={isProjectSource}
          listShots={listShots}
          onAddShot={handleAddShot}
          onGoToShots={handleGoToShots}
          onReviewShot={setReviewShot}
          onSelectShot={handleSelectShot}
          selectedShotId={selectedShotId}
        />

        {/* ═══ 中：预览 + 时间线 ═══
         * 这里是 `section[aria-label]` 而不是 `<main>`：外壳的 `SidebarInset` 已经是本屏唯一的
         * `<main>`，再套一个会让地标嵌套 + 重复（axe `landmark-main-is-top-level` /
         * `landmark-no-duplicate-main`，ISSUE #6170）。三段地标各给唯一可访问名，
         * 读屏的「按地标导航」才分得清左右中（`landmark-unique`）。 */}
        <section
          aria-label="成片预览与时间线"
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden p-5 pb-3"
        >
          <FilmStudioPreviewPanel
            c={c}
            exportDisabled={
              c.loading ||
              !c.videoWorkflowId ||
              (c.shotSource === "project" &&
                (c.activeProjectId === null ||
                  c.activeProjectId === "" ||
                  c.projectShotCount === 0))
            }
            onExport={() => {
              void (c.shotSource === "project" ? c.createFromProject() : c.create());
            }}
          />
          <FilmStudioTimeline bgmName={c.bgmName} />
        </section>

        {/* ═══ 右：属性面板（280px） ═══ */}
        <FilmStudioPropertyPanel c={c} selectedShot={selectedShot} />
      </div>

      {/* ── Status Bar：只报可核实的生产条件，不再假称连接 / 模型 / GPU 就绪 ──
       * `role="status"` 挂在内部的文本容器上，不挂在 `<footer>` 上：`footer` 的地标角色是
       * `contentinfo`，`aria-allowed-role` 不允许它再声明 `status`（ISSUE #6170）。
       * 活区要播报的也只是那串状态文本，不是一个地标。 */}
      <footer className="border-border-subtle bg-panel-deep z-base relative flex h-6 shrink-0 items-center justify-center gap-2 border-t">
        <StatusDot sizeClass="size-1.75" state={statusDot} />
        <span aria-live="polite" className="text-ink-muted text-2xs" role="status">
          {statusText}
        </span>
      </footer>

      {/* AI 评审弹窗：镜头行「评审」按钮打开；重生成后刷新左栏镜头列表。 */}
      {reviewShot && c.activeProjectId !== null && c.activeProjectId !== "" && (
        <ShotReviewDialog
          onOpenChange={(next) => {
            if (!next) {
              setReviewShot(null);
            }
          }}
          onRegenerated={() => {
            void c.reloadProjectShots();
          }}
          open
          projectId={c.activeProjectId}
          shot={{ id: reviewShot.id, name: reviewShot.name }}
        />
      )}
    </div>
  );
};
