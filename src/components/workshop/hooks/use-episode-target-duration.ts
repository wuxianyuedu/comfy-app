"use client";

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "~/trpc/react";

/** 当前工坊项目归属集的目标时长（秒）；未归入任何集或未设置时为 null。 */
export function useEpisodeTargetDuration(projectId: string): number | null {
  const trpc = useTRPC();
  const query = useQuery(
    trpc.series.byProject.queryOptions({ projectId }, { enabled: projectId !== "" }),
  );
  return query.data?.targetDurationSec ?? null;
}
