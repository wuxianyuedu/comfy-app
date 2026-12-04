"use client";

// ── 模式契约的「使用量 / 影响面」取数（ISSUE #5747 / #5755）────────────
// 视图层不自己发请求（规范 17）：工作流按 taskType、模型适配器按 modes 各取一份，
// 在这里合并成「模式码 → 使用量」的唯一口径，导航与影响面区块共用同一份数字。

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { upperToken } from "~/lib/upper-token";
import { useTRPC } from "~/trpc/react";

export type ModeUsage = {
  modelNames: Array<string>;
  models: number;
  workflowNames: Array<string>;
  workflows: number;
};

const STALE = { staleTime: 30_000, refetchOnWindowFocus: false } as const;

export function useModeContractUsage() {
  const trpc = useTRPC();
  const workflowsQ = useQuery(trpc.workflow.list.queryOptions({ includeDisabled: true }, STALE));
  const adaptersQ = useQuery(trpc.llm.workshopAdaptersSummary.queryOptions(undefined, STALE));

  const usage = useMemo(() => {
    const byMode = new Map<string, ModeUsage>();
    const ensure = (code: string): ModeUsage => {
      let found = byMode.get(code);
      if (!found) {
        found = { modelNames: [], models: 0, workflowNames: [], workflows: 0 };
        byMode.set(code, found);
      }
      return found;
    };
    for (const row of workflowsQ.data?.workflows ?? []) {
      if (row.taskType) {
        const entry = ensure(upperToken(row.taskType));
        entry.workflows += 1;
        entry.workflowNames.push(row.name);
      }
    }
    for (const model of adaptersQ.data?.models ?? []) {
      for (const mode of model.modes) {
        const entry = ensure(upperToken(mode));
        entry.models += 1;
        entry.modelNames.push(model.name);
      }
    }
    return byMode;
  }, [workflowsQ.data, adaptersQ.data]);

  return { usage, loading: workflowsQ.isLoading || adaptersQ.isLoading };
}
