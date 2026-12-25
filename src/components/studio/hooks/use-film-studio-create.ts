"use client";

// ── 成片工作室：两个「创建成片」动作（从 use-film-studio-actions 拆分）
// create 走自由文本剧本，createFromProject 走统一项目的镜头；两者共用启动尾链。

import { useCallback } from "react";
import type { SizeSpec } from "~/lib/media/size-presets";
import { vanillaApi } from "~/trpc/vanilla";
import { useToast } from "../panels/ToastProvider";

export function useFilmStudioCreate({
  activeProjectId,
  bgmFadeIn,
  bgmFadeOut,
  bgmLoop,
  bgmName,
  bgmVolume,
  fps,
  frames,
  imageWorkflowId,
  launchFilm,
  lipSyncWorkflowId,
  projectShotCount,
  script,
  size,
  styleSlug,
  subtitleOn,
  title,
  type,
  videoWorkflowId,
}: {
  activeProjectId: string | null;
  bgmFadeIn: number;
  bgmFadeOut: number;
  bgmLoop: boolean;
  bgmName: string | null;
  bgmVolume: number;
  fps: number;
  frames: number;
  imageWorkflowId: string;
  launchFilm: (mutate: () => Promise<{ id: string }>, successText: string) => Promise<void>;
  lipSyncWorkflowId: string;
  projectShotCount: number;
  script: string;
  size: SizeSpec;
  styleSlug: string;
  subtitleOn: boolean;
  title: string;
  type: string;
  videoWorkflowId: string;
}) {
  const { error: toastError } = useToast();

  const create = useCallback(async () => {
    if (!script.trim()) {
      toastError("请先输入剧本或创意");
      return;
    }
    await launchFilm(
      () =>
        vanillaApi.film.create.mutate({
          title,
          script,
          type,
          styleSlug: styleSlug || null,
          size,
          fps,
          framesPerShot: frames,
          subtitleOn,
          bgmName,
          bgmVolume,
          bgmFadeIn,
          bgmFadeOut,
          bgmLoop,
          ...(videoWorkflowId ? { videoWorkflowId } : {}),
          ...(imageWorkflowId ? { imageWorkflowId } : {}),
          ...(lipSyncWorkflowId ? { lipSyncWorkflowId } : {}),
        }),
      "已启动一键成片，正在逐镜生成…",
    );
  }, [
    script,
    title,
    type,
    styleSlug,
    size,
    fps,
    frames,
    subtitleOn,
    bgmName,
    bgmVolume,
    bgmFadeIn,
    bgmFadeOut,
    bgmLoop,
    videoWorkflowId,
    imageWorkflowId,
    lipSyncWorkflowId,
    launchFilm,
    toastError,
  ]);

  const createFromProject = useCallback(async () => {
    if (activeProjectId === null || activeProjectId === "" || projectShotCount === 0) {
      toastError("当前项目还没有镜头，请先在工坊产出镜头");
      return;
    }
    await launchFilm(
      () =>
        vanillaApi.film.createFromProject.mutate({
          projectId: activeProjectId,
          subtitleOn,
          bgmName,
          bgmVolume,
          bgmFadeIn,
          bgmFadeOut,
          bgmLoop,
          ...(videoWorkflowId ? { videoWorkflowId } : {}),
          ...(imageWorkflowId ? { imageWorkflowId } : {}),
          ...(lipSyncWorkflowId ? { lipSyncWorkflowId } : {}),
        }),
      "已用项目镜头启动成片，正在逐镜生成…",
    );
  }, [
    activeProjectId,
    projectShotCount,
    subtitleOn,
    bgmName,
    bgmVolume,
    bgmFadeIn,
    bgmFadeOut,
    bgmLoop,
    videoWorkflowId,
    imageWorkflowId,
    lipSyncWorkflowId,
    launchFilm,
    toastError,
  ]);

  return { create, createFromProject };
}
