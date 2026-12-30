"use client";

/**
 * 系列 / 季 / 集 组织者（FR-SR-01/02/04，#2508）。纯视图：tRPC 取数与变更全来自 useSeriesOrganizer
 *（逻辑层，规范 17 / 硬闸 S3），本文件不出现 useQuery(trpc.series…)。「一个项目 = 一集」：
 * 系列 → 季 → 集，集可挂一个 projectId（assignCurrentProject）。
 */

import { Skeleton } from "~/components/ui/skeleton";
import { useSeriesOrganizer } from "./hooks/use-series-organizer";
import {
  SeriesOrganizerEpisodeSection,
  SeriesOrganizerSeasonSection,
  SeriesOrganizerSeriesSection,
} from "./SeriesOrganizerSections";
import { SeriesCharacterLibrary } from "./SeriesCharacterLibrary";
import { ProjectActivityPanel } from "./ProjectActivityPanel";
import { SeriesQueryError } from "./SeriesQueryError";

type SeriesOrganizerProps = {
  /** 当前项目 id（来自 workspace 的活跃项目）。提供时展示「本项目归属」并支持一键归入某集。 */
  projectId?: string | undefined;
};

export const SeriesOrganizer = ({ projectId }: SeriesOrganizerProps) => {
  const c = useSeriesOrganizer(projectId);
  const ep = c.currentEp;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="u-title">系列 / 季 / 集</h2>
        <span className="text-ink-faint text-xs">把项目归入系列层级（FR-SR：多剧集组织）</span>
      </div>

      {/* ── 本项目当前归属 ─────────────────────────── */}
      {projectId !== undefined && projectId !== "" && (
        <div className="border-border bg-surface-1 flex items-center gap-3 rounded-xl border px-3 py-2 text-xs">
          <span className="text-ink-muted">本项目当前归属：</span>
          <div className="min-w-0 flex-1 font-medium">
            {c.queryStates.currentEp.loading && ep === undefined ? (
              /* 骨架条（ISSUE #4749）：归属查询进行中的占位，不再是一行「加载中…」。 */
              <Skeleton className="inline-block h-4 w-44 align-middle" />
            ) : c.queryStates.currentEp.error ? (
              <SeriesQueryError state={c.queryStates.currentEp} />
            ) : ep ? (
              `第 ${ep.episodeNumber} 集「${ep.title || "未命名"}」`
            ) : (
              "未归入任何集"
            )}
          </div>
        </div>
      )}

      <SeriesOrganizerSeriesSection c={c} />
      <SeriesOrganizerSeasonSection c={c} />
      <SeriesOrganizerEpisodeSection c={c} projectId={projectId} />

      {/* ── 系列角色库（选中系列后）────────────────────── */}
      {c.seriesId !== null && c.seriesId !== "" && (
        <div className="border-border flex flex-col gap-2 border-l-2 pl-3">
          <SeriesCharacterLibrary c={c} projectId={projectId} />
        </div>
      )}

      <ProjectActivityPanel projectId={projectId} />
    </section>
  );
};
