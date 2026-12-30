import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("~/lib/browser-storage", () => ({
  readStorageItem: vi.fn(() => null),
  writeStorageItem: vi.fn(),
}));
vi.mock("~/lib/workflow/workflow-run-store", () => ({
  getWorkflowRunStoreSnapshot: vi.fn(() => 0),
  listWorkflowRuns: vi.fn(() => []),
  subscribeWorkflowRunStore: vi.fn(() => () => undefined),
}));

import { useWorkflowLibraryFilters } from "./use-workflow-library-filters";
import type { WorkflowRow } from "../workflow-library-config";

const row = (id: string, name: string) =>
  ({
    id,
    name,
    source: "custom",
    sourcePath: null,
    taskType: "i2i",
    defaultMode: "i2i",
    modelTags: [],
    workflowIO: null,
    paramMap: null,
    enabled: true,
    updatedAt: "2026-01-01T00:00:00.000Z",
  }) as unknown as WorkflowRow;

describe("useWorkflowLibraryFilters", () => {
  it("清除筛选会重置搜索与筛选项，且可识别选中项被筛选隐藏", () => {
    const workflows = [row("wf-1", "Alpha"), row("wf-2", "Beta")];
    const { result } = renderHook(() => useWorkflowLibraryFilters(workflows, [], "wf-1"));

    act(() => {
      result.current.setSearch("Beta");
    });
    expect(result.current.hasActiveFilters).toBe(true);
    expect(result.current.selectedHiddenByFilter).toBe(true);

    act(() => {
      result.current.clearFilters();
    });
    expect(result.current.search).toBe("");
    expect(result.current.hasActiveFilters).toBe(false);
    expect(result.current.selectedHiddenByFilter).toBe(false);
  });
});
