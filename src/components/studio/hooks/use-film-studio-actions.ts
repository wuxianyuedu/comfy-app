"use client";

// ── 成片工作室：成片动作与轮询（从 use-film-studio 拆出）
// 持有成片状态、详情拉取、创建/取消/重新合成、BGM 上传与进行中轮询。

import { useCallback, useMemo, useState } from "react";

import { useBusyAction } from "~/components/ui/use-busy-action";
import { useInterval } from "~/components/ui/use-interval";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { uploadBgm } from "~/lib/film/bgm-client";
import { isRecord } from "~/lib/is-record";
import type { SizeSpec } from "~/lib/media/size-presets";
import { vanillaApi } from "~/trpc/vanilla";

import { useToast } from "../panels/ToastProvider";
import { useFilmStudioClipActions } from "./use-film-studio-clip-actions";
import { useFilmStudioCreate } from "./use-film-studio-create";
import { useFilmStudioRecentFilm } from "./use-film-studio-recent-film";
import { FILM_POLL_MS, type Film, isFilmRunning } from "../film/film-studio-config";

const FILM_STRING_FIELDS = ["id", "title", "script", "type", "size", "status"] as const;
const FILM_NUMBER_FIELDS = ["fps", "framesPerShot", "progress"] as const;
const FILM_BOOLEAN_FIELDS = ["subtitleOn"] as const;
const FILM_NULLABLE_STRING_FIELDS = ["styleSlug", "bgmName", "error", "finalVideo"] as const;
const FILM_OPTIONAL_NULLABLE_FIELDS = ["subtitleBurnError"] as const;

/**
 * /api/film/[id] 返回原始 FilmProject 行，status / logs 等字段比本地
 * Film 视图类型更宽；按视图必需的字段逐项做运行时校验后才收窄。
 */
function isFilmView(value: unknown): value is Film {
  if (!isRecord(value)) {
    return false;
  }
  for (const key of FILM_STRING_FIELDS) {
    if (typeof value[key] !== "string") {
      return false;
    }
  }
  for (const key of FILM_NUMBER_FIELDS) {
    if (typeof value[key] !== "number") {
      return false;
    }
  }
  for (const key of FILM_BOOLEAN_FIELDS) {
    if (typeof value[key] !== "boolean") {
      return false;
    }
  }
  for (const key of FILM_NULLABLE_STRING_FIELDS) {
    if (value[key] !== null && typeof value[key] !== "string") {
      return false;
    }
  }
  for (const key of FILM_OPTIONAL_NULLABLE_FIELDS) {
    const field = value[key];
    if (field !== undefined && field !== null && typeof field !== "string") {
      return false;
    }
  }
  return Array.isArray(value["shots"]);
}

type FilmStudioActionsArgs = {
  activeProjectId: string | null;
  bgmFadeIn: number;
  bgmFadeOut: number;
  bgmLoop: boolean;
  bgmName: string | null;
  bgmVolume: number;
  fps: number;
  frames: number;
  imageWorkflowId: string;
  lipSyncWorkflowId: string;
  projectShotCount: number;
  refreshBgmLibrary: () => Promise<void>;
  script: string;
  setBgmName: (value: string | null) => void;
  size: SizeSpec;
  styleSlug: string;
  subtitleOn: boolean;
  title: string;
  type: string;
  videoWorkflowId: string;
};

export function useFilmStudioActions({
  activeProjectId,
  bgmFadeIn,
  bgmFadeOut,
  bgmLoop,
  bgmName,
  bgmVolume,
  fps,
  frames,
  imageWorkflowId,
  lipSyncWorkflowId,
  projectShotCount,
  refreshBgmLibrary,
  script,
  setBgmName,
  size,
  styleSlug,
  subtitleOn,
  title,
  type,
  videoWorkflowId,
}: FilmStudioActionsArgs) {
  const { success, error: toastError, info } = useToast();

  /* 反馈通道适配：每条动作的成功通道本来就不同（「已启动」与「已上传」走
   * `success`、「已取消」走 `info`），失败一律 `toastError`（规范 16 §16.2.4.30：
   * 通道是调用处的选择，出口只负责「什么时候报、报什么」）。 */
  const reportSuccess = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? success(detail) : toastError(detail)),
    [success, toastError],
  );
  const reportInfo = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? info(detail) : toastError(detail)),
    [info, toastError],
  );

  const [film, setFilm] = useState<Film | null>(null);
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）：两个动作此前复位都写在动作之后。 */
  const actionBusy = useBusyAction();

  /* 拉一次详情。轮询本身由 `useInterval` 按「是否在跑」驱动，这里不再自己
   * 起停定时器（规范 16 §16.2.4.15）—— 此前 `fetchDetail` 里 `??= setInterval`
   * 自启、跑完再 `stopPoll()` 自停，是「一个异步动作自己管自己的取消」。 */
  const fetchDetail = useCallback(async (id: string) => {
    try {
      // /api/film/[id] 返回原始 FilmProject 行（status/logs/shots 比本地
      // `Film` 视图类型更宽，shape 由路由固定）；经 unknown 收窄为 UI 视图类型。
      const data = await vanillaApi.film.detail.query({ id });
      const filmRow: unknown = data.film;
      if (isFilmView(filmRow)) {
        setFilm(filmRow);
      }
    } catch {
      /* catch-ignore: 拉详情失败静默忽略，下一次轮询会重试 */
    }
  }, []);

  useFilmStudioRecentFilm({ activeProjectId, fetchDetail });

  /* 「建片 → start → 拉详情」的共用尾链：create 与 createFromProject
   * 只在「用哪条 create mutation」上不同，其余（启动 + 轮询起手 + 反馈通道）一致。 */
  const launchFilm = useCallback(
    async (mutate: () => Promise<{ id: string }>, successText: string): Promise<void> => {
      await actionBusy.run(() =>
        runAsyncAction(
          async () => {
            const { id } = await mutate();
            await vanillaApi.film.start.mutate({ id });
            await fetchDetail(id);
          },
          { report: reportSuccess, failureText: "启动失败", successText },
        ),
      );
    },
    [actionBusy, fetchDetail, reportSuccess],
  );

  const { create, createFromProject } = useFilmStudioCreate({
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
  });

  const cancel = useCallback(async () => {
    if (!film) {
      return;
    }
    await runAsyncAction(
      async () => {
        await vanillaApi.film.cancel.mutate({ id: film.id });
        await fetchDetail(film.id);
      },
      { report: reportInfo, failureText: "取消失败", successText: "已取消" },
    );
  }, [film, fetchDetail, reportInfo]);

  const recompose = useCallback(async () => {
    if (!film) {
      return;
    }
    /* 成功静默：合成本身要几分钟，界面有进度与产物，多一句 toast 反而是噪声。 */
    await actionBusy.run(() =>
      runAsyncAction(
        async () => {
          await vanillaApi.film.compose.mutate({ id: film.id });
          await fetchDetail(film.id);
        },
        { report: reportInfo, failureText: "重新合成失败" },
      ),
    );
  }, [film, fetchDetail, reportInfo, actionBusy]);

  const uploadBgmFile = useCallback(
    async (file: File) => {
      /* 这一处成功走 `success`（明确的完成）而不是 `info` —— 上传是用户
       * 点下去要结果的短动作，值得一句「已上传」。文件名（动作的产物）在
       * `action` 里顺手写进 state，不由反馈通道承担。 */
      await runAsyncAction(
        async () => {
          const name = await uploadBgm(file);
          setBgmName(name);
          await refreshBgmLibrary();
          return name;
        },
        {
          report: reportSuccess,
          failureText: "BGM 上传失败",
          successText: "背景音乐已上传",
        },
      );
    },
    [refreshBgmLibrary, reportSuccess, setBgmName],
  );

  const running = useMemo(() => !!film && isFilmRunning(film.status), [film]);
  const { decideClip, retakeRejectedClip } = useFilmStudioClipActions({
    actionBusy,
    fetchDetail,
    film,
    reportSuccess,
  });

  /* 成片在跑时按 `FILM_POLL_MS` 轮询详情，跑完自动停 —— 「要不要轮询」由 `running`
   * 决定，不再由 `fetchDetail` 自己起停定时器。`immediate: false`：进 running 那一次
   * 详情已由 create / cancel / recompose 显式拉过，再补一次只会重刷刚拿到的状态。
   * `useInterval` 每次渲染把回调搬进 ref，所以闭包始终读到最新的 `film.id`。 */
  const pollId = film?.id ?? null;
  useInterval(
    () => {
      if (pollId !== null && pollId !== "") {
        void fetchDetail(pollId);
      }
    },
    { ms: running ? FILM_POLL_MS : null, immediate: false },
  );

  return {
    film,
    running,
    loading: actionBusy.busy,
    refreshDetail: fetchDetail,
    create,
    createFromProject,
    cancel,
    decideClip,
    recompose,
    retakeRejectedClip,
    uploadBgmFile,
  };
}
