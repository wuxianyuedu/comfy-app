"use client";

// ── 成片工作室：片段级审批动作（从 use-film-studio-actions 拆出，守住视图热点行数）
import { useCallback } from "react";

import type { BusyAction } from "~/components/ui/use-busy-action";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import type { ClipDecision } from "~/lib/film/clip-approval";
import { vanillaApi } from "~/trpc/vanilla";

import type { Film } from "../film/film-studio-config";

type FilmStudioClipActionsArgs = {
  actionBusy: BusyAction;
  fetchDetail: (id: string) => Promise<void>;
  film: Film | null;
  reportSuccess: ActionReport;
};

export function useFilmStudioClipActions({
  actionBusy,
  fetchDetail,
  film,
  reportSuccess,
}: FilmStudioClipActionsArgs) {
  /** 片段级审批：批准 / 驳回 / 重置单镜片段决定，并刷新成片详情。 */
  const decideClip = useCallback(
    async (filmShotId: string, decision: ClipDecision, reason?: string) => {
      if (!film) {
        return;
      }
      const filmId = film.id;
      await actionBusy.run(() =>
        runAsyncAction(
          async () => {
            await vanillaApi.film.setClipDecision.mutate({
              id: filmId,
              shotId: filmShotId,
              decision,
              ...(reason === undefined ? {} : { reason }),
            });
            await fetchDetail(filmId);
          },
          {
            report: reportSuccess,
            failureText: "片段审批失败",
            successText:
              decision === "approved"
                ? "片段已批准"
                : decision === "rejected"
                  ? "片段已驳回"
                  : "片段已恢复待审批",
          },
        ),
      );
    },
    [actionBusy, fetchDetail, film, reportSuccess],
  );

  /** 只重出被驳回的片段（可指定单镜），成功后刷新成片详情。 */
  const retakeRejectedClip = useCallback(
    async (filmShotId?: string) => {
      if (!film) {
        return;
      }
      const filmId = film.id;
      await actionBusy.run(() =>
        runAsyncAction(
          async () => {
            await vanillaApi.film.retakeRejected.mutate({
              id: filmId,
              ...(filmShotId === undefined ? {} : { shotId: filmShotId }),
            });
            await fetchDetail(filmId);
          },
          { report: reportSuccess, failureText: "重出片段失败", successText: "已重出被驳回片段" },
        ),
      );
    },
    [actionBusy, fetchDetail, film, reportSuccess],
  );

  return { decideClip, retakeRejectedClip };
}
