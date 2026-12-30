"use client";

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "~/trpc/react";
import type { ConsistencyRow } from "~/lib/workshop/consistency-gate";

/** 当前项目的一致性读数行（给纯展示面板 ConsistencyPanel 用）。 */
export function useConsistencyCheck(projectId: string): {
  rows: Array<ConsistencyRow>;
} {
  const trpc = useTRPC();
  const query = useQuery(
    trpc.workshop.checkConsistency.queryOptions({ projectId }, { enabled: projectId !== "" }),
  );
  return { rows: query.data?.rows ?? [] };
}
