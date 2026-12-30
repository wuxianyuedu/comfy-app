"use client";

// ── 成片工作室：项目镜头状态与退回重做（从 use-film-studio 拆出）
// 负责活跃项目的镜头列表、镜头来源选择与退回某镜的逻辑。

import { useCallback, useEffect, useRef, useState } from "react";

import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useScopedProjectId } from "~/components/studio/project-workspace/ProjectScope";
import { fetchProduction } from "~/lib/production/production-client";
import type { LipSyncMode } from "~/lib/film/lip-sync";
import { requestShotLipSync, requestShotRedo } from "~/lib/production/shot-writeback";
import { beginStaleRun } from "~/lib/stale-run";

import { productionShotsToShotList, type ShotListItem } from "../film/film-studio-config";

/** 成片镜头来源：统一项目的镜头（工坊产出），或自由文本剧本自动分镜。 */
export type FilmShotSource = "project" | "script";

export function useFilmStudioProjectShots(projectIdOverride?: string | null) {
  /* 进入时读一次所属项目的镜头数；用户没手动选过来源、且项目确有镜头时，
   * 默认切到「项目镜头」。项目页签显式传 projectId，独立使用时回落全局活跃项目。 */
  const scopedProjectId = useScopedProjectId();
  const [fallbackProjectId] = useState<string | null>(() => getActiveId());
  const activeProjectId =
    projectIdOverride === undefined ? (scopedProjectId ?? fallbackProjectId) : projectIdOverride;
  const [projectShotCount, setProjectShotCount] = useState(0);
  const [projectShots, setProjectShots] = useState<Array<ShotListItem>>([]);
  const [shotSource, setShotSourceState] = useState<FilmShotSource>("script");
  const sourceChosenRef = useRef(false);
  const setShotSource = useCallback((source: FilmShotSource) => {
    sourceChosenRef.current = true;
    setShotSourceState(source);
  }, []);

  const applyProjectShots = useCallback((list: Array<ShotListItem>) => {
    setProjectShots(list);
    setProjectShotCount(list.length);
    // 用户未手动选过来源、且项目确有镜头 → 默认走项目镜头。
    if (list.length > 0 && !sourceChosenRef.current) {
      setShotSourceState("project");
    }
  }, []);

  const fetchProjectShots = useCallback(async (): Promise<Array<ShotListItem>> => {
    if (activeProjectId === null || activeProjectId === "") {
      return [];
    }
    const prod = await fetchProduction(activeProjectId);
    const raw = prod && Array.isArray(prod.shots) ? prod.shots : [];
    return productionShotsToShotList(raw);
  }, [activeProjectId]);

  /* 读活跃项目的镜头 → 左栏真实列表（production.shots）。挂载用 beginStaleRun
   * 守卫（卸载即不落地）；redoShot 退回某镜后重载列表。 */
  useEffect(() => {
    if (activeProjectId === null || activeProjectId === "") {
      return;
    }
    const guard = beginStaleRun();
    void (async () => {
      const list = await fetchProjectShots();
      guard.commit(() => {
        applyProjectShots(list);
      });
    })();
    return () => {
      guard.dispose();
    };
  }, [activeProjectId, fetchProjectShots, applyProjectShots]);

  const reloadProjectShots = useCallback(async () => {
    applyProjectShots(await fetchProjectShots());
  }, [fetchProjectShots, applyProjectShots]);

  /** 单镜「退回让 AI 重做」：写回项目 + 刷新左栏列表（画布/工坊镜头行的退回入口共用）。 */
  const redoShot = useCallback(
    async (shotId: string) => {
      if (activeProjectId === null || activeProjectId === "") {
        return;
      }
      await requestShotRedo(activeProjectId, shotId);
      await reloadProjectShots();
    },
    [activeProjectId, reloadProjectShots],
  );

  /** 单镜口型同步开关：写回项目镜头，下一拍成片按该开关路由。 */
  const setShotLipSync = useCallback(
    async (shotId: string, mode: LipSyncMode) => {
      if (activeProjectId === null || activeProjectId === "") {
        return;
      }
      await requestShotLipSync(activeProjectId, shotId, mode);
      await reloadProjectShots();
    },
    [activeProjectId, reloadProjectShots],
  );

  return {
    activeProjectId,
    projectShotCount,
    projectShots,
    shotSource,
    setShotSource,
    reloadProjectShots,
    redoShot,
    setShotLipSync,
  };
}
