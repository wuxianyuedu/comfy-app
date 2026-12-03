"use client";

// ── 工作流库：多选与批量动作（#5733）────────────────────────────────
// 只编排既有单条实现：启用 / 停用、删除、模型标签都复用 controller 的 mutation；
// 批量下载 / 导出只生成可读清单。逐条汇总成败，不因一条失败中断其余项。

import { useCallback, useMemo, useState } from "react";

import { downloadJson, downloadText } from "~/lib/browser-io";
import type { WorkflowRow } from "../workflow-library-config";

export type WorkflowBatchController = {
  applyTags: (tagNames: ReadonlyArray<string>) => Promise<void>;
  busy: boolean;
  clear: () => void;
  deleteSelected: () => Promise<void>;
  downloadManifest: (format: "json" | "txt") => void;
  selectedIds: ReadonlySet<string>;
  selectedRows: Array<WorkflowRow>;
  selectMany: (ids: ReadonlyArray<string>) => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  toggleSelected: (id: string) => void;
};

export function useWorkflowBatch(args: {
  applyEnabled: (id: string, enabled: boolean) => Promise<void>;
  patchTags: (id: string, names: Array<string>) => Promise<string | null>;
  reload: () => void;
  remove: (id: string) => Promise<void>;
  rows: Array<WorkflowRow>;
  setRows: (updater: (rows: Array<WorkflowRow>) => Array<WorkflowRow>) => void;
  toast: { error: (text: string) => void; info: (text: string) => void };
}): WorkflowBatchController {
  const { applyEnabled, patchTags, reload, remove, rows, setRows, toast } = args;
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.has(row.id)),
    [rows, selectedIds],
  );

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);
  const selectMany = useCallback((ids: ReadonlyArray<string>) => {
    setSelectedIds((previous) => new Set([...previous, ...ids]));
  }, []);
  const clear = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      if (busy || selectedRows.length === 0) {
        return;
      }
      setBusy(true);
      const failed: Array<string> = [];
      const succeeded = new Set<string>();
      for (const row of selectedRows) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- 顺序执行：逐条汇总成败，失败不挡其余项
          await applyEnabled(row.id, enabled);
          succeeded.add(row.id);
        } catch {
          failed.push(row.name);
        }
      }
      const ok = succeeded.size;
      setRows((previous) =>
        previous.map((row) =>
          succeeded.has(row.id) ? { ...row, enabled, usable: enabled && row.usable } : row,
        ),
      );
      reload();
      setBusy(false);
      if (ok > 0) {
        toast.info(`已${enabled ? "启用" : "停用"} ${String(ok)} 条工作流`);
      }
      if (failed.length > 0) {
        toast.error(`${String(failed.length)} 条失败：${failed.slice(0, 3).join("、")}`);
      }
    },
    [applyEnabled, busy, reload, selectedIds, selectedRows, setRows, toast],
  );

  const deleteSelected = useCallback(async () => {
    if (busy || selectedRows.length === 0) {
      return;
    }
    setBusy(true);
    const failed: Array<string> = [];
    const succeeded = new Set<string>();
    for (const row of selectedRows) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- 顺序执行：逐条汇总成败，失败不挡其余项
        await remove(row.id);
        succeeded.add(row.id);
      } catch {
        failed.push(row.name);
      }
    }
    const ok = succeeded.size;
    setRows((previous) => previous.filter((row) => !succeeded.has(row.id)));
    setSelectedIds(new Set());
    reload();
    setBusy(false);
    if (ok > 0) {
      toast.info(`已删除 ${String(ok)} 条工作流记录（磁盘原件不受影响）`);
    }
    if (failed.length > 0) {
      toast.error(`${String(failed.length)} 条删除失败：${failed.slice(0, 3).join("、")}`);
    }
  }, [busy, reload, remove, selectedIds, selectedRows, setRows, toast]);

  const applyTags = useCallback(
    async (tagNames: ReadonlyArray<string>) => {
      if (busy || selectedRows.length === 0 || tagNames.length === 0) {
        return;
      }
      setBusy(true);
      const failed: Array<string> = [];
      let ok = 0;
      for (const row of selectedRows) {
        const merged = [...new Set([...(row.modelTags ?? []), ...tagNames])];
        // oxlint-disable-next-line no-await-in-loop -- 顺序执行：逐条汇总成败，失败不挡其余项
        const failure = await patchTags(row.id, merged);
        if (failure === null) {
          ok += 1;
        } else {
          failed.push(row.name);
        }
      }
      setBusy(false);
      if (ok > 0) {
        toast.info(`已为 ${String(ok)} 条工作流补充模型标签`);
      }
      if (failed.length > 0) {
        toast.error(`${String(failed.length)} 条打标签失败：${failed.slice(0, 3).join("、")}`);
      }
    },
    [busy, patchTags, selectedRows, toast],
  );

  const downloadManifest = useCallback(
    (format: "json" | "txt") => {
      if (selectedRows.length === 0) {
        return;
      }
      const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
      const entries = selectedRows.map((row) => ({
        enabled: row.enabled !== false,
        id: row.id,
        modelTags: row.modelTags ?? [],
        name: row.name,
        origin: row.source ?? row.origin ?? "unknown",
        taskType: row.taskType,
      }));
      if (format === "json") {
        downloadJson(
          { exportedAt: new Date().toISOString(), workflows: entries },
          `workflows-${stamp}.json`,
        );
        return;
      }
      const lines = entries.map(
        (entry) =>
          `- ${entry.name}｜${entry.taskType}｜${entry.origin}｜${entry.enabled ? "启用" : "停用"}｜模型：${entry.modelTags.join(", ") || "无"}｜id=${entry.id}`,
      );
      downloadText(
        [`工作流批量清单（${String(entries.length)} 条）`, ...lines].join("\n"),
        `workflows-${stamp}.txt`,
        "text/plain;charset=utf-8",
      );
    },
    [selectedRows],
  );

  return {
    applyTags,
    busy,
    clear,
    deleteSelected,
    downloadManifest,
    selectMany,
    selectedIds,
    selectedRows,
    setEnabled,
    toggleSelected,
  };
}
