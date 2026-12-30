"use client";

/**
 * 工作流库的「筛选 / 排序 / 派生列表」子 hook（use-workflow-library 的拆分件）：
 * 搜索、多选筛选、排序（持久化到本地存储）以及过滤结果、计数与当前选中行派生。
 */
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import {
  getWorkflowRunStoreSnapshot,
  listWorkflowRuns,
  subscribeWorkflowRunStore,
} from "~/lib/workflow/workflow-run-store";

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

  // 运行记录变化（新运行完成/登记）时刷新最近运行排序与时间展示。
  const runSnapshot = useSyncExternalStore(
    subscribeWorkflowRunStore,
    getWorkflowRunStoreSnapshot,
    getWorkflowRunStoreSnapshot,
  );

  const filteredWorkflows = useMemo(() => {
    // 依赖 runSnapshot：运行记录变化时重算最近运行时间/排序。
    void runSnapshot;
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
  }, [workflows, search, sourceFilters, typeFilters, modelFilter, sortBy, sortDir, runSnapshot]);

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

  const hasActiveFilters =
    search.trim() !== "" ||
    sourceFilters.length !== WORKFLOW_SOURCES.length ||
    typeFilters.length !== WORKFLOW_TYPE_CATEGORIES.length ||
    modelFilter !== "all";

  const selectedHiddenByFilter = useMemo(
    () => selectedRow !== null && !filteredWorkflows.some((row) => row.id === selectedRow.id),
    [filteredWorkflows, selectedRow],
  );

  const clearFilters = useCallback(() => {
    setSearch("");
    setSourceFilters([...WORKFLOW_SOURCES]);
    setTypeFilters([...WORKFLOW_TYPE_CATEGORIES]);
    setModelFilter("all");
  }, []);

  const libraryEmpty = workflows.length === 0 && localPending.length === 0;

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
    selectedHiddenByFilter,
    hasActiveFilters,
    clearFilters,
    libraryEmpty,
  };
}
