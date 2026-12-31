// 工作流批量动作（#5733）：选择集、启用/停用、删除、标签与清单导出的汇总语义。
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ downloadJson: vi.fn(), downloadText: vi.fn() }));
vi.mock("~/lib/browser-io", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory75(io),
);

import { useWorkflowBatch } from "./use-workflow-batch";
import type { WorkflowRow } from "../workflow-library-config";

afterEach(cleanup);

function row(id: string, name: string, over: Partial<WorkflowRow> = {}): WorkflowRow {
  return { createdAt: new Date("2026-01-01T00:00:00Z"), id, name, taskType: "t2i", ...over };
}

function setup() {
  const toast = { error: vi.fn(), info: vi.fn() };
  let rows = [row("a", "甲", { modelTags: ["旧"] }), row("b", "乙")];
  const applyEnabled = vi.fn(() => Promise.resolve());
  const remove = vi.fn((id: string) =>
    id === "b" ? Promise.reject(new Error("boom")) : Promise.resolve(),
  );
  const patchTags = vi.fn(() => Promise.resolve(null));
  const reload = vi.fn();
  const { result } = renderHook(() =>
    useWorkflowBatch({
      applyEnabled,
      patchTags,
      reload,
      remove,
      rows,
      setRows: (updater) => {
        rows = updater(rows);
      },
      toast,
    }),
  );
  return { applyEnabled, patchTags, reload, remove, result, toast };
}

describe("useWorkflowBatch", () => {
  it("选择集跨操作保留；启用只更新成功项", async () => {
    const s = setup();
    act(() => {
      s.result.current.toggleSelected("a");
      s.result.current.selectMany(["b"]);
    });
    expect(s.result.current.selectedIds.size).toBe(2);

    await act(async () => {
      await s.result.current.setEnabled(false);
    });
    expect(s.applyEnabled).toHaveBeenCalledTimes(2);
    expect(s.toast.info).toHaveBeenCalledWith("已停用 2 条工作流");
    expect(s.reload).toHaveBeenCalledTimes(1);
  });

  it("删除逐条汇总：失败项不被当作已删，并提示失败", async () => {
    const s = setup();
    act(() => {
      s.result.current.selectMany(["a", "b"]);
    });
    await act(async () => {
      await s.result.current.deleteSelected();
    });
    expect(s.remove).toHaveBeenCalledTimes(2);
    expect(s.toast.info).toHaveBeenCalledWith("已删除 1 条工作流记录（磁盘原件不受影响）");
    expect(s.toast.error).toHaveBeenCalledWith("1 条删除失败：乙");
  });

  it("打标签并入原有标签；清单导出拿完整选择集", async () => {
    const s = setup();
    act(() => {
      s.result.current.toggleSelected("a");
    });
    await act(async () => {
      await s.result.current.applyTags(["新"]);
    });
    expect(s.patchTags).toHaveBeenCalledWith("a", ["旧", "新"]);

    s.result.current.downloadManifest("json");
    expect(io.downloadJson).toHaveBeenCalledWith(
      expect.objectContaining({ workflows: [expect.objectContaining({ id: "a" })] }),
      expect.stringMatching(/^workflows-.*\.json$/),
    );
  });
});
