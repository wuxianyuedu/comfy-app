"use client";

/**
 * 工作流库的「筛选 / 排序 / 派生列表」子 hook（use-workflow-library 的拆分件）：
 * 搜索、多选筛选、排序（持久化到本地存储）以及过滤结果、计数与当前选中行派生。
 */
import { useCallback, useMemo, useState } from "react";

import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { listWorkflowRuns } from "~/lib/workflow/workflow-run-store";

import {
  countBySource,
  countByType,
  filterPending,
  filterWorkflows,
  type PendingRow,
  type SortBy,
  type WorkflowSource,
  type WorkflowTypeCategory,
  WORKFLOW_SOURCES,
  WORKFLOW_TYPE_CATEGORIES,
  type WorkflowRow,
} from "../workflow-library-config";

const SORT_BY_KEY = "workflow-library-sort-by:v1";
const SORT_DIR_KEY = "workflow-library-sort-dir:v1";

export function useWorkflowLibraryFilters(
  workflows: Array<WorkflowRow>,
  localPending: Array<PendingRow>,
  selectedId: string | null,
) {
  const [search, setSearch] = useState("");
  /* 多选筛选：默认全勾 = 显示全部（等价旧「全部」）。 */
  const [sourceFilters, setSourceFilters] = useState<Array<WorkflowSource>>([...WORKFLOW_SOURCES]);
  const [typeFilters, setTypeFilters] = useState<Array<WorkflowTypeCategory>>([
    ...WORKFLOW_TYPE_CATEGORIES,
  ]);
  const [modelFilter, setModelFilter] = useState<string>("all");
  const [sortBy, setSortByState] = useState<SortBy>(() => {
    const raw = readStorageItem(SORT_BY_KEY);
    const allowed = ["createdAt", "updatedAt", "recentRun", "name", "source", "taskType"] as const;
    return allowed.find((v) => v === raw) ?? "createdAt";
  });
  const [sortDir, setSortDirState] = useState<"asc" | "desc">(() => {
    const raw = readStorageItem(SORT_DIR_KEY);
    return raw === "asc" || raw === "desc" ? raw : "desc";
  });
  const setSortBy = useCallback((value: SortBy) => {
    setSortByState(value);
    writeStorageItem(SORT_BY_KEY, value);
  }, []);
  const setSortDir = useCallback((value: "asc" | "desc") => {
    setSortDirState(value);
    writeStorageItem(SORT_DIR_KEY, value);
  }, []);

  const filteredWorkflows = useMemo(() => {
    const lastRunAt: Record<string, number> = {};
    for (const run of listWorkflowRuns()) {
      const ts = run.startedAt;
      if (!Number.isFinite(ts)) {
        continue;
      }
      const prev = lastRunAt[run.workflowId] ?? 0;
      if (ts > prev) {
        lastRunAt[run.workflowId] = ts;
      }
    }
    return filterWorkflows(workflows, {
      sources: sourceFilters,
      types: typeFilters,
      model: modelFilter,
      search,
      sortBy,
      sortDir,
      lastRunAt,
    });
  }, [workflows, search, sourceFilters, typeFilters, modelFilter, sortBy, sortDir]);

  const pendingRows = useMemo(
    () =>
      filterPending(localPending, {
        model: modelFilter,
        search,
        sources: sourceFilters,
        types: typeFilters,
      }),
    [localPending, modelFilter, search, sourceFilters, typeFilters],
  );

  const sourceCounts = useMemo(
    () => countBySource(workflows, localPending),
    [workflows, localPending],
  );

  const typeCounts = useMemo(() => countByType(workflows, localPending), [workflows, localPending]);

  const selectedRow = useMemo(
    () => workflows.find((workflow) => workflow.id === selectedId) ?? null,
    [workflows, selectedId],
  );

  return {
    workflows: filteredWorkflows,
    pendingRows,
    sourceCounts,
    typeCounts,
    search,
    setSearch,
    sourceFilters,
    setSourceFilters,
    typeFilters,
    setTypeFilters,
    modelFilter,
    setModelFilter,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    selectedRow,
  };
}
