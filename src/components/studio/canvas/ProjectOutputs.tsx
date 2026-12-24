"use client";

import { FolderOpen, Image as ImageIcon } from "lucide-react";

import { emitAppEvent, subscribeAppEvent } from "~/lib/app-events";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Skeleton } from "~/components/ui/skeleton";
import { Badge } from "~/components/ui/badge";
import { PageHeader } from "~/components/ui/page-header";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Icon } from "~/components/ui/icon";
import { ReadErrorState } from "~/components/ui/read-error-state";
import { SelectMenu } from "~/components/ui/select-menu";
import { useFlashState } from "~/components/ui/use-flash-state";
import { artifactDirDisplay } from "~/lib/media/output-layout";
import { taxonomyFrom } from "~/lib/media/artifact-taxonomy";
import { downloadText } from "~/lib/browser-io";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { ProjectOutputsMetadataSheet } from "./ProjectOutputsMetadataSheet";
import {
  getActiveId,
  getProject,
  listProjects,
  type CanvasProject,
} from "~/lib/project-canvas/canvas-store";
import { useProjectOutputs } from "../hooks/use-project-outputs.ts";
import { VirtualizedOutputGrid, taskCover } from "./ProjectOutputsParts";

/* 本屏只消费项目的 id/name：按内容比较决定要不要换引用（ISSUE #4600）。
 * 索引缓存是原位变更的（数组引用恒定），必须比内容而不是比引用。 */
function sameProjectRows(prev: Array<CanvasProject>, next: Array<CanvasProject>): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  return prev.every((project, index) => {
    const candidate = next[index];
    return (
      candidate !== undefined &&
      project.id === candidate.id &&
      project.name === candidate.name &&
      project.updatedAt === candidate.updatedAt
    );
  });
}

export const ProjectOutputs = () => {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Array<CanvasProject>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /* 「已复制 ✓」的一次性反馈：亮 1.5s 自动复位（连点/卸载由 hook 收口）。 */
  const copied = useFlashState();

  useEffect(() => {
    /* 事件回调里要基于「当前列表」做增量判断，state 闭包会过期 —— 镜像一份。 */
    const projectsRef = { current: [] as Array<CanvasProject> };
    const syncAll = () => {
      setProjectId(getActiveId());
      const next = listProjects();
      setProjects((prev) => (sameProjectRows(prev, next) ? prev : next));
      projectsRef.current = next;
    };
    /* 自动保存（save）不动 active-id，那一行就地更新（ISSUE #4600）：
     * 名字没变连 setState 都省掉——编辑期每 500ms 一拍的广播不再打穿这个
     * （可能隐藏着的）页签。新转正的项目（不在当前列表）走全量同步。 */
    const applySave = (savedId: string): boolean => {
      const saved = getProject(savedId);
      if (saved === null) {
        return false;
      }
      const prev = projectsRef.current;
      const idx = prev.findIndex((project) => project.id === saved.id);
      const current = prev[idx];
      if (idx === -1 || current === undefined) {
        return false;
      }
      if (current.name === saved.name) {
        return true;
      }
      const next = [...prev];
      next[idx] = saved;
      projectsRef.current = next;
      setProjects(next);
      return true;
    };
    syncAll();
    return subscribeAppEvent("comfyapp:canvas-store-changed", (payload) => {
      if (
        payload.reason === "save" &&
        payload.projectId !== undefined &&
        applySave(payload.projectId)
      ) {
        return;
      }
      syncAll();
    });
  }, []);

  const {
    outputs,
    loading,
    error: outputsError,
    refetch: refetchOutputs,
  } = useProjectOutputs(projectId);

  const activeProject = useMemo(
    () => projects.find((project) => project.id === projectId) ?? null,
    [projects, projectId],
  );

  const selected = useMemo(
    () => outputs.find((output) => output.id === selectedId) ?? null,
    [outputs, selectedId],
  );

  // 封面：最新产出里最有代表性的图（优先图像，其次视频首帧）。
  const cover = useMemo(() => {
    for (const o of outputs) {
      const c = taskCover(o.images);
      if (c) {
        return c;
      }
    }
    return null;
  }, [outputs]);

  const metaJson = useMemo(() => {
    if (!selected) {
      return "";
    }
    return JSON.stringify(
      {
        id: selected.id,
        workflowName: selected.workflowName,
        type: selected.type,
        status: selected.status,
        prompt: selected.prompt,
        negativePrompt: selected.negativePrompt,
        seed: selected.seed,
        size: selected.size,
        sampler: selected.sampler,
        steps: selected.steps,
        cfg: selected.cfg,
        checkpoint: selected.checkpoint,
        referenceImages: selected.referenceImages,
        createdAt: selected.createdAt,
        files: selected.images.map((image) => ({
          localPath: image.localPath,
          mediaType: image.mediaType,
          seed: image.seed,
          width: image.width,
          height: image.height,
        })),
        /* 相对应用根的落点，形状来自布局那一处（组件里抄字面量 = 搬一次根就说错话）。 */
        savePath: artifactDirDisplay(
          taxonomyFrom({
            mediaType: selected.images[0]?.mediaType,
            modelName: selected.workflowName,
            modeCode: selected.type,
          }),
          selected.id,
        ),
      },
      null,
      2,
    );
  }, [selected]);

  /* 复制的成败都交给出口（规范 16 §16.2.4.43）：成功亮一下按钮，失败也亮 ——
   * 此前这里`if (!ok) return;` 把失败整个吞掉，按钮一动不动，用户以为成了。 */
  const [copyFailed, setCopyFailed] = useState(false);
  const copy = useCopyFeedback({
    onSuccess: () => {
      setCopyFailed(false);
      copied.flash();
    },
    onFailure: () => {
      setCopyFailed(true);
    },
  });
  const handleCopy = useCallback(() => {
    if (!metaJson) {
      return;
    }
    copy(metaJson);
  }, [metaJson, copy]);

  const handleExport = useCallback(() => {
    if (!metaJson || !selected) {
      return;
    }
    downloadText(metaJson, `output-${selected.id}.json`);
  }, [metaJson, selected]);

  const goCanvas = useCallback(() => {
    emitAppEvent("workspace:navigate", { view: "canvas" });
  }, []);

  if (projectId === null || projectId === "") {
    return (
      <DocumentFrame backdrop={<AuroraBackdrop />} className="px-6 py-8" width="medium">
        <EmptyState
          action={
            <Button onClick={goCanvas} size="sm" variant="outline">
              <Icon data-icon="inline-start" name="play" size={16} />
              去画布新建或打开项目
            </Button>
          }
          description="请先在「画布」中创建或打开一个项目，生成结果会自动归档到项目目录并在这里展示。"
          icon={FolderOpen}
          minHeightClass="min-h-[60vh]"
          title="还没有打开任何画布项目"
        />
      </DocumentFrame>
    );
  }
  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="medium"
    >
      {/* ── Header ──
          这一屏的标题是**项目名**（数据），不是屏名 —— 所以走 `title` 而不是在
          旁边再挂一个「产出」（屏名已经在页签上了，重复一遍是 ISSUE #1423 那族
          「一屏两名」）。数量徽标 + 项目切换器同理进 `extra` / `actions`。 */}
      <PageHeader
        actions={
          <>
            <SelectMenu
              labels={Object.fromEntries(projects.map((p) => [p.id, p.name]))}
              onChange={setProjectId}
              options={projects.map((p) => p.id)}
              value={projectId}
            />
            <Button
              className="border-border-strong text-ink-muted hover:text-ink h-auto rounded-lg px-3 py-2"
              onClick={refetchOutputs}
              size="sm"
              variant="outline"
            >
              <Icon data-icon="inline-start" name="refresh-cw" size={16} />
              刷新
            </Button>
          </>
        }
        className="mb-5"
        extra={
          <Badge className="mt-1" size="pill-md" tone="primary">
            {/* 读失败时数字 0 有「真实为 0」的误导含义（#6096）；没加载出内容就别说 0。 */}
            {outputsError !== null && outputs.length === 0
              ? "读取失败"
              : `${outputs.length} 个产出`}
          </Badge>
        }
        title={activeProject?.name ?? "未命名项目"}
      />

      {/* ── Cover banner ── */}
      <div className="border-primary/20 relative mb-6 h-45 overflow-hidden rounded-2xl border">
        {loading ? (
          /* 加载期不打印成品态文案：封面区补 loading 档，与真实 `h-45` 封面同形。 */
          <Skeleton aria-label="加载封面" className="h-full w-full rounded-none" role="status" />
        ) : cover ? (
          <MediaThumbnail
            alt=""
            autoPlay
            className="h-full w-full object-cover"
            loop
            src={cover.localPath}
          />
        ) : (
          <div className="text-ink-muted from-primary/10 to-accent/20 grid h-full place-items-center bg-linear-to-br text-sm">
            生成结果将作为封面展示在这里
          </div>
        )}
        <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/30 to-transparent" />
        <div className="absolute bottom-3 left-4">
          <span className="text-2xs bg-primary/90 rounded-md px-2 py-0.5 font-semibold text-white">
            封面
          </span>
          <p className="font-title mt-1.5 text-lg font-bold text-white drop-shadow">
            {activeProject?.name ?? "未命名项目"} · 创作合集
          </p>
        </div>
      </div>

      {/* ── Output grid ── */}
      {!loading && outputsError !== null && outputs.length === 0 ? (
        /* 读失败 ≠ 没有产出（#6096）：不再显示「还没有产出」+「去画布跑一次生成」，
         * 那会把服务端异常说成「你的东西不在」；这里给原因 + 重试。 */
        <ReadErrorState
          description={outputsError}
          icon={ImageIcon}
          minHeightClass="min-h-70"
          onRetry={refetchOutputs}
          title="产出读取失败"
        />
      ) : !loading && outputs.length === 0 ? (
        <EmptyState
          action={
            <Button onClick={goCanvas} size="sm" variant="outline">
              <Icon data-icon="inline-start" name="play" size={16} />
              去画布跑一次生成
            </Button>
          }
          description="在画布里跑一次生成，结果会自动归档到本项目目录。"
          icon={ImageIcon}
          minHeightClass="min-h-70"
          title="还没有产出"
        />
      ) : (
        <VirtualizedOutputGrid
          loading={loading}
          onSelect={setSelectedId}
          outputs={outputs}
          selectedId={selectedId}
        />
      )}

      <ProjectOutputsMetadataSheet
        copyFailed={copyFailed}
        copySucceeded={copied.on}
        onClose={() => {
          setSelectedId(null);
        }}
        onCopy={handleCopy}
        onExport={handleExport}
        selected={selected}
      />
    </DocumentFrame>
  );
};
