"use client";

// ── 成片工作室：进入时载入当前项目最近一部成片（从 use-film-studio-actions 拆出）
import { useEffect } from "react";

import { isRecord } from "~/lib/is-record";
import { vanillaApi } from "~/trpc/vanilla";

type FilmStudioRecentFilmArgs = {
  activeProjectId: string | null;
  fetchDetail: (id: string) => Promise<void>;
};

/** 进入成片工作室时载入当前项目最近一部成片，让片段审批不再依赖先点一次「导出」。 */
export function useFilmStudioRecentFilm({
  activeProjectId,
  fetchDetail,
}: FilmStudioRecentFilmArgs): void {
  useEffect(() => {
    if (activeProjectId === null || activeProjectId === "") {
      return;
    }
    const cancelledRef = { current: false };
    void (async () => {
      try {
        const data = await vanillaApi.film.list.query();
        const films = isRecord(data) && Array.isArray(data.films) ? data.films : [];
        const latest = films.find((item) => isRecord(item) && item.projectId === activeProjectId);
        if (!cancelledRef.current && isRecord(latest) && typeof latest.id === "string") {
          await fetchDetail(latest.id);
        }
      } catch {
        /* catch-ignore: 最近成片读取失败不影响新建 / 导出动作 */
      }
    })();
    return () => {
      cancelledRef.current = true;
    };
  }, [activeProjectId, fetchDetail]);
}
