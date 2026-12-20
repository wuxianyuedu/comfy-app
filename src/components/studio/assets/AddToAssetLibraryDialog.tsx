"use client";

/**
 * `AddToAssetLibraryDialog` — 历史页任务卡的「加入资产库」弹窗（ISSUE #4868）。
 * 三步：① 选归属（公共 / 项目）→ ② 项目档选项目 → ③ 选分类 + 可选子目录。
 * 入库把该任务的每张产物各存一条资产，并随行保存完整生成参数快照。
 */
import { useState } from "react";
import { Check, FolderPlus } from "lucide-react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";
import { SelectChip } from "~/components/ui/select-chip";
import { useSidebarProjects } from "~/components/studio/hooks/use-sidebar-projects";
import { cn } from "~/lib/utils";

import {
  ASSET_CATEGORIES,
  ASSET_SCOPES,
  assetCategoryLabel,
  isAssetScopeKey,
  type AssetCategoryKey,
  type AssetScopeKey,
} from "./asset-categories";
import { type AssetCandidate, useAddToAssetLibrary } from "./hooks/use-asset-library";
import { useAddManyCandidates } from "./hooks/use-add-many-candidates";
import type { TaskItem } from "../history/history-types";

export type AssetBatchResult = {
  failed: Array<{ message: string; taskId: string; taskName: string }>;
  ok: number;
};

export const AddToAssetLibraryDialog = ({
  candidate = null,
  candidates = null,
  onBatchResult,
  onClose,
  task = null,
  taskId = null,
  taskIds = null,
  tasks = null,
}: {
  /** 调研页（脸库 / 风格库）的远端生图结果；与 task / taskId 二选一。 */
  candidate?: AssetCandidate | null;
  /** 批量入库的远端候选（维度 C · 素材库结果网格）；与 taskIds 可混用。 */
  candidates?: Array<AssetCandidate> | null;
  /** 批量入库结果（历史页多选）；逐条失败明细交回调用方汇总。 */
  onBatchResult?: (result: AssetBatchResult) => void;
  onClose: () => void;
  task?: TaskItem | null;
  /** 只拿到本地任务号的落点（调研页本地通道）用它，不必伪造整行 TaskItem。 */
  taskId?: string | null;
  /** 批量入库的本地任务号清单（维度 C）；与 tasks 二选一 —— 调研页只有任务号。 */
  taskIds?: Array<string> | null;
  /** 批量入库的任务（#5704）；非空时优先于单任务 / 候选。 */
  tasks?: Array<TaskItem> | null;
}) => {
  const projects = useSidebarProjects();
  const { addManyToLibrary, addFromCandidate, addToLibrary, pending } =
    useAddToAssetLibrary(onClose);
  const { addManyCandidates } = useAddManyCandidates();
  const batchLock = useReentrancyLock();
  const [scope, setScope] = useState<AssetScopeKey>("public");
  const [projectId, setProjectId] = useState<string>("");
  const [category, setCategory] = useState<AssetCategoryKey>(candidate?.category ?? "reference");
  const [subdir, setSubdir] = useState<string>("");

  const batchTasks = tasks ?? [];
  const batchTaskIds = taskIds ?? [];
  const batchCandidates = candidates ?? [];
  const batchCount = batchTasks.length + batchTaskIds.length + batchCandidates.length;
  const batchMode = batchCount > 0;
  const activeProject = projects.find((p) => p.id === projectId) ?? null;
  const target = batchMode
    ? (batchTasks[0] ?? null)
    : (task ?? candidate ?? (taskId === null ? null : { id: taskId }));
  const canSubmit =
    batchMode ||
    (target !== null && (scope === "public" || (projectId !== "" && activeProject !== null)));

  /* 入库对象摘要（#5983 P1-a）：这是一次写库动作，确认前得让用户核对「存的到底是哪几张」。
   * 单条给「工作流名 + 产物数」，批量给前 3 条工作流名 +「等」+ 共 N 条 + 预计入库张数。 */
  const singleName =
    task?.workflowName ?? (candidate === null ? "" : (candidate.workflowName ?? ""));
  const singleImages = task?.outputCount ?? 0;
  const previewNames = [
    ...batchTasks.slice(0, 3).map((item) => item.workflowName),
    ...batchCandidates.slice(0, 3).map((item) => item.workflowName ?? ""),
  ].filter((item) => item !== "");
  const batchImages = batchTasks.reduce((sum, item) => sum + (item.outputCount ?? 0), 0);
  const targetSummary =
    target === null && !batchMode
      ? ""
      : batchMode
        ? `${previewNames.join("、")}${previewNames.length < batchCount ? " 等" : ""} · 共 ${String(batchCount)} 条${
            batchImages > 0 ? ` · 预计入库 ${String(batchImages)} 张` : ""
          }`
        : singleName === ""
          ? ""
          : `${singleName}${singleImages > 0 ? ` · 预计入库 ${String(singleImages)} 张` : ""}`;

  const submit = () => {
    if (target === null || !canSubmit) {
      return;
    }
    const shared = {
      scope,
      ...(scope === "project" ? { projectId } : {}),
      category,
      subdir: subdir.trim(),
    };
    if (batchMode) {
      if (!batchLock.tryEnter()) {
        return;
      }
      void (async () => {
        try {
          const failed: AssetBatchResult["failed"] = [];
          let ok = 0;
          const allTaskIds = [...batchTasks.map((item) => item.id), ...batchTaskIds];
          if (allTaskIds.length > 0) {
            const result = await addManyToLibrary({ ...shared, taskIds: allTaskIds });
            ok += result.ok;
            failed.push(
              ...result.failed.map((failure) => ({
                ...failure,
                taskName:
                  batchTasks.find((item) => item.id === failure.taskId)?.workflowName ??
                  failure.taskId,
              })),
            );
          }
          if (batchCandidates.length > 0) {
            const result = await addManyCandidates({ ...shared, candidates: batchCandidates });
            ok += result.ok;
            failed.push(
              ...result.failed.map((failure) => ({
                message: failure.message,
                taskName:
                  batchCandidates.find((item) => item.sourceUrl === failure.id)?.workflowName ?? "",
                taskId: failure.id,
              })),
            );
          }
          onBatchResult?.({ failed, ok });
          onClose();
        } finally {
          batchLock.exit();
        }
      })();
      return;
    }
    if (candidate !== null) {
      void addFromCandidate({ ...candidate, ...shared });
      return;
    }
    if (task !== null) {
      void addToLibrary({ ...shared, taskId: task.id });
      return;
    }
    if (taskId !== null) {
      void addToLibrary({ ...shared, taskId });
    }
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={target !== null}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>加入资产库</DialogTitle>
          <DialogDescription>
            {target === null
              ? ""
              : batchMode
                ? `把选中的 ${batchTasks.length} 条任务产物沉淀为可复用资产，连同完整生成参数一并保存；逐条汇总成败。`
                : "把这次生成的产物沉淀为可复用资产，连同完整生成参数一并保存。"}
          </DialogDescription>
          {targetSummary !== "" && (
            /* 确认前把「入库的是哪几张」摆到屏上（#5983 P1-a），不只写在按钮标签里。 */
            <p
              className="text-ink-body text-2xs bg-subtle rounded-md px-2.5 py-1.5"
              data-testid="asset-target-summary"
            >
              本次入库对象：{targetSummary}
            </p>
          )}
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {/* ── ① 归属 ── RadioGroup 承担互斥选中语义（P77：不手写 aria-pressed）。 */}
          <div className="flex flex-col gap-2">
            <p className="text-ink-soft text-sm font-semibold">① 选择归属</p>
            <RadioGroup
              className="grid grid-cols-2 gap-3"
              onValueChange={(value) => {
                const next = String(value);
                if (isAssetScopeKey(next)) {
                  setScope(next);
                }
              }}
              value={scope}
            >
              {ASSET_SCOPES.map((option) => {
                const active = scope === option.key;
                return (
                  <Label
                    className={cn(
                      "flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors",
                      active
                        ? "border-primary bg-primary/10"
                        : "border-border-subtle hover:bg-subtle",
                    )}
                    htmlFor={`asset-scope-${option.key}`}
                    key={option.key}
                  >
                    <span className="flex items-center gap-2">
                      <RadioGroupItem id={`asset-scope-${option.key}`} value={option.key} />
                      <span className="text-ink-strong text-sm font-medium">{option.label}</span>
                    </span>
                    <span className="text-ink-fainter text-xs">{option.hint}</span>
                  </Label>
                );
              })}
            </RadioGroup>
          </div>

          {/* ── ② 项目（仅项目档） ── */}
          {scope === "project" && (
            <div className="flex flex-col gap-2">
              <p className="text-ink-soft text-sm font-semibold">② 选择项目</p>
              <NativeSelect
                aria-label="选择所属项目"
                className="w-full"
                onChange={(event) => {
                  setProjectId(event.target.value);
                }}
                value={projectId}
              >
                <NativeSelectOption value="">请选择项目…</NativeSelectOption>
                {projects.map((project) => (
                  <NativeSelectOption key={project.id} value={project.id}>
                    {project.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {projects.length === 0 ? (
                /* 「项目资产」在没有可用项目时本是一条死路（canSubmit 因 projectId 为空恒
                   false、主按钮 disabled 却无解释）——给原因与替代出口（#5983 P1-b）。 */
                <div className="border-warning/30 bg-warning/10 text-warning-strong flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                  <span>当前没有可选项目；可先创建并推送项目，或改选「公共资产」。</span>
                  <Button
                    onClick={() => {
                      setScope("public");
                    }}
                    size="xs"
                    variant="outline"
                  >
                    改选公共资产
                  </Button>
                </div>
              ) : (
                projectId !== "" &&
                activeProject !== null && (
                  <p className="text-ink-fainter text-2xs">已选：{activeProject.name}</p>
                )
              )}
            </div>
          )}

          {/* ── ③ 分类 + 子目录 ── */}
          <div className="flex flex-col gap-2">
            <p className="text-ink-soft text-sm font-semibold">
              {scope === "project" ? "③ 选择分类与子目录" : "② 选择分类与子目录"}
            </p>
            <div aria-label="选择分类" className="flex flex-wrap gap-2" role="radiogroup">
              {ASSET_CATEGORIES.map((option) => (
                <SelectChip
                  key={option.key}
                  onClick={() => {
                    setCategory(option.key);
                  }}
                  selected={category === option.key}
                  shape="pill"
                >
                  <span>{assetCategoryLabel(option.key)}</span>
                </SelectChip>
              ))}
            </div>
            <FieldLabel className="text-ink-fainter text-2xs" htmlFor="asset-subdir">
              子目录（可选）
            </FieldLabel>
            <Input
              id="asset-subdir"
              onChange={(event) => {
                setSubdir(event.target.value);
              }}
              placeholder="例如：街景 / 雨夜（留空存入分类根目录）"
              value={subdir}
            />
          </div>

          <p className="bg-success/15 text-ink-body flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs">
            <Check aria-hidden className="text-success-strong size-4 shrink-0" />
            将连同完整生成参数一并入库，确保任何时候都能重新生成
          </p>
        </div>

        {/* 批量入库逐条耗时（#5983 P2-a）：pending 期间给「共 N 条」+ 行内骨架的进展感，
            不让用户对着「入库中…」猜是卡住还是在跑；结果仍由 onBatchResult 一次汇总。 */}
        {pending && batchMode && (
          <div className="flex flex-col gap-1.5 pb-2" data-testid="asset-batch-progress">
            <p className="text-ink-muted flex items-center gap-2 text-xs">
              <Spinner className="size-3.5" />
              正在逐条入库（共 {batchTasks.length} 条）…
            </p>
            <div className="flex flex-col gap-1">
              <Skeleton className="bg-muted h-2 w-full" />
              <Skeleton className="bg-muted h-2 w-4/5" />
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5">
          <Button className="rounded-lg px-4" onClick={onClose} size="xs" variant="outline">
            取消
          </Button>
          <Button
            className="rounded-lg px-4"
            disabled={!canSubmit || pending}
            onClick={submit}
            size="xs"
          >
            <FolderPlus aria-hidden className="size-4" data-icon="inline-start" />
            {pending
              ? "入库中…"
              : batchMode
                ? `加入资产库（${batchTasks.length} 条）`
                : "加入资产库"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
