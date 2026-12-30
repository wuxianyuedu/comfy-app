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
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";
import { useSidebarProjects } from "~/components/studio/hooks/use-sidebar-projects";
import { normalizeFolderPath } from "~/lib/media/asset-folders";

import { AssetCategorySubdirField, AssetProjectField, AssetScopeField } from "./AssetDialogFields";
import type { AssetCategoryKey, AssetScopeKey } from "./asset-categories";
import { type AssetCandidate, useAddToAssetLibrary } from "./hooks/use-asset-library";
import { useAddManyCandidates } from "./hooks/use-add-many-candidates";
import type { TaskItem } from "../history/history-types";

export type AssetBatchResult = {
  failed: Array<{ message: string; taskId: string; taskName: string }>;
  ok: number;
};

type BatchInput = {
  candidates?: Array<AssetCandidate> | null;
  taskIds?: Array<string> | null;
  tasks?: Array<TaskItem> | null;
};

type SubmitContext = {
  addFromCandidate: ReturnType<typeof useAddToAssetLibrary>["addFromCandidate"];
  addManyCandidates: ReturnType<typeof useAddManyCandidates>["addManyCandidates"];
  addManyToLibrary: ReturnType<typeof useAddToAssetLibrary>["addManyToLibrary"];
  addToLibrary: ReturnType<typeof useAddToAssetLibrary>["addToLibrary"];
  batchCandidates: Array<AssetCandidate>;
  batchLock: ReturnType<typeof useReentrancyLock>;
  batchMode: boolean;
  batchTaskIds: Array<string>;
  batchTasks: Array<TaskItem>;
  candidate: AssetCandidate | null;
  canSubmit: boolean;
  category: AssetCategoryKey;
  hasTarget: boolean;
  normalizedSubdir: string | null;
  onBatchResult?: ((result: AssetBatchResult) => void) | undefined;
  onClose: () => void;
  projectId: string;
  scope: AssetScopeKey;
  task: TaskItem | null;
  taskId: string | null;
};

function deriveSubdir(raw: string): {
  normalizedSubdir: string | null;
  subdirInvalid: boolean;
} {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { normalizedSubdir: null, subdirInvalid: false };
  }
  const normalized = normalizeFolderPath(trimmed);
  return { normalizedSubdir: normalized, subdirInvalid: normalized === null };
}

function hasResolvableTarget(
  batchMode: boolean,
  task: TaskItem | null,
  candidate: AssetCandidate | null,
  taskId: string | null,
): boolean {
  return batchMode || task !== null || candidate !== null || taskId !== null;
}

function isScopeReady(
  scope: AssetScopeKey,
  projectId: string,
  activeProject: { id: string } | null,
): boolean {
  if (scope === "public") {
    return true;
  }
  return projectId !== "" && activeProject !== null;
}

function buildBatchInfo(input: BatchInput): {
  count: number;
  images: number;
  previewNames: Array<string>;
} {
  const batchTasks = input.tasks ?? [];
  const batchTaskIds = input.taskIds ?? [];
  const batchCandidates = input.candidates ?? [];
  const names = [
    ...batchTasks.slice(0, 3).map((item) => item.workflowName),
    ...batchCandidates.slice(0, 3).map((item) => item.workflowName ?? ""),
  ].filter((item) => item !== "");
  const images =
    batchTasks.reduce((sum, item) => sum + (item.outputCount ?? 0), 0) + batchCandidates.length;
  return {
    count: batchTasks.length + batchTaskIds.length + batchCandidates.length,
    images,
    previewNames: names,
  };
}

function buildSingleSummary(task: TaskItem | null, candidate: AssetCandidate | null): string {
  if (task !== null) {
    const images = task.outputCount ?? 0;
    return `${task.workflowName}${images > 0 ? ` · 预计入库 ${String(images)} 张` : ""}`;
  }
  if (candidate === null) {
    return "";
  }
  const name = candidate.workflowName ?? "";
  return name === "" ? "" : name;
}

function buildTargetSummary(args: {
  batchInfo: { count: number; images: number; previewNames: Array<string> };
  batchMode: boolean;
  candidate: AssetCandidate | null;
  hasTarget: boolean;
  task: TaskItem | null;
}): string {
  const { batchInfo, batchMode, candidate, hasTarget, task } = args;
  if (hasTarget === false) {
    return "";
  }
  if (!batchMode) {
    return buildSingleSummary(task, candidate);
  }
  const names = batchInfo.previewNames.join("、");
  const gap = names === "" ? "" : " ";
  const more = batchInfo.previewNames.length > 0 && batchInfo.previewNames.length < batchInfo.count;
  const imagesText = batchInfo.images > 0 ? ` · 预计入库 ${String(batchInfo.images)} 张` : "";
  return `${names}${gap}${more ? "等 · " : ""}共 ${String(batchInfo.count)} 条${imagesText}`;
}

function dialogDescription(hasTarget: boolean, batchMode: boolean, count: number): string {
  if (hasTarget === false) {
    return "";
  }
  if (batchMode) {
    return `把选中的 ${String(count)} 条任务产物沉淀为可复用资产，连同完整生成参数一并保存；逐条汇总成败。`;
  }
  return "把这次生成的产物沉淀为可复用资产，连同完整生成参数一并保存。";
}

function addButtonLabel(pending: boolean, batchMode: boolean, count: number): string {
  if (pending) {
    return "入库中…";
  }
  return batchMode ? `加入资产库（${String(count)} 条）` : "加入资产库";
}

async function runBatchSubmit(ctx: SubmitContext): Promise<void> {
  const shared = {
    scope: ctx.scope,
    ...(ctx.scope === "project" ? { projectId: ctx.projectId } : {}),
    category: ctx.category,
    subdir: ctx.normalizedSubdir ?? "",
  };
  const failed: AssetBatchResult["failed"] = [];
  let ok = 0;
  const allTaskIds = [...ctx.batchTasks.map((item) => item.id), ...ctx.batchTaskIds];
  if (allTaskIds.length > 0) {
    const result = await ctx.addManyToLibrary({ ...shared, taskIds: allTaskIds });
    ok += result.ok;
    failed.push(
      ...result.failed.map((failure) => ({
        ...failure,
        taskName:
          ctx.batchTasks.find((item) => item.id === failure.taskId)?.workflowName ?? failure.taskId,
      })),
    );
  }
  if (ctx.batchCandidates.length > 0) {
    const result = await ctx.addManyCandidates({ ...shared, candidates: ctx.batchCandidates });
    ok += result.ok;
    failed.push(
      ...result.failed.map((failure) => ({
        message: failure.message,
        taskName:
          ctx.batchCandidates.find((item) => item.sourceUrl === failure.id)?.workflowName ?? "",
        taskId: failure.id,
      })),
    );
  }
  ctx.onBatchResult?.({ failed, ok });
  ctx.onClose();
}

function submitAction(ctx: SubmitContext): void {
  if (!ctx.hasTarget || !ctx.canSubmit) {
    return;
  }
  const shared = {
    scope: ctx.scope,
    ...(ctx.scope === "project" ? { projectId: ctx.projectId } : {}),
    category: ctx.category,
    subdir: ctx.normalizedSubdir ?? "",
  };
  if (ctx.batchMode) {
    if (!ctx.batchLock.tryEnter()) {
      return;
    }
    void (async () => {
      try {
        await runBatchSubmit(ctx);
      } finally {
        ctx.batchLock.exit();
      }
    })();
    return;
  }
  if (ctx.candidate !== null) {
    void ctx.addFromCandidate({ ...ctx.candidate, ...shared });
    return;
  }
  if (ctx.task !== null) {
    void ctx.addToLibrary({ ...shared, taskId: ctx.task.id });
    return;
  }
  if (ctx.taskId !== null) {
    void ctx.addToLibrary({ ...shared, taskId: ctx.taskId });
  }
}

const BatchProgress = ({ count }: { count: number }) => (
  /* 批量入库逐条耗时：pending 期间给「共 N 条」+ 行内骨架的进展感，
     不让用户对着「入库中…」猜是卡住还是在跑；结果仍由 onBatchResult 一次汇总。 */
  <div className="flex flex-col gap-1.5 pb-2" data-testid="asset-batch-progress">
    <p className="text-ink-muted flex items-center gap-2 text-xs">
      <Spinner className="size-3.5" />
      正在逐条入库（共 {String(count)} 条）…
    </p>
    <div className="flex flex-col gap-1">
      <Skeleton className="bg-muted h-2 w-full" />
      <Skeleton className="bg-muted h-2 w-4/5" />
    </div>
  </div>
);

export const AddToAssetLibraryDialog = (props: {
  candidate?: AssetCandidate | null;
  candidates?: Array<AssetCandidate> | null;
  onBatchResult?: (result: AssetBatchResult) => void;
  onClose: () => void;
  task?: TaskItem | null;
  taskId?: string | null;
  taskIds?: Array<string> | null;
  tasks?: Array<TaskItem> | null;
}) => {
  const {
    candidate = null,
    candidates = null,
    task = null,
    taskId = null,
    taskIds = null,
    tasks = null,
  } = props;
  const projects = useSidebarProjects();
  const { addManyToLibrary, addFromCandidate, addToLibrary, pending } = useAddToAssetLibrary(
    props.onClose,
  );
  const { addManyCandidates } = useAddManyCandidates();
  const batchLock = useReentrancyLock();
  const [scope, setScope] = useState<AssetScopeKey>("public");
  const [projectId, setProjectId] = useState<string>("");
  const [category, setCategory] = useState<AssetCategoryKey>(candidate?.category ?? "reference");
  const [subdir, setSubdir] = useState<string>("");

  const batchTasks = tasks ?? [];
  const batchTaskIds = taskIds ?? [];
  const batchCandidates = candidates ?? [];
  const batchInfo = buildBatchInfo({ candidates, taskIds, tasks });
  const batchMode = batchInfo.count > 0;
  const activeProject = projects.find((item) => item.id === projectId) ?? null;
  /* 批量模式（tasks / taskIds / candidates 任一非空）也要能打开弹窗：
   * 此前 `batchTasks[0] ?? null` 在只有 taskIds / candidates 时为 null，弹窗根本不出来。 */
  const hasTarget = hasResolvableTarget(batchMode, task, candidate, taskId);
  /* 子目录按与服务端同一规则在提交前校验。 */
  const { normalizedSubdir, subdirInvalid } = deriveSubdir(subdir);
  const scopeReady = isScopeReady(scope, projectId, activeProject);
  /* 批量模式不再豁免项目校验：项目档必须选定项目才算可提交。 */
  const canSubmit = hasTarget && scopeReady && !subdirInvalid;
  const targetSummary = buildTargetSummary({ batchInfo, batchMode, candidate, hasTarget, task });

  const submit = () => {
    submitAction({
      addFromCandidate,
      addManyCandidates,
      addManyToLibrary,
      addToLibrary,
      batchCandidates,
      hasTarget,
      batchLock,
      batchMode,
      batchTaskIds,
      batchTasks,
      canSubmit,
      candidate,
      category,
      normalizedSubdir,
      onBatchResult: props.onBatchResult,
      onClose: props.onClose,
      projectId,
      scope,
      task,
      taskId,
    });
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          props.onClose();
        }
      }}
      open={hasTarget}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>加入资产库</DialogTitle>
          <DialogDescription>
            {dialogDescription(hasTarget, batchMode, batchInfo.count)}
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
          <AssetScopeField idPrefix="asset" onChange={setScope} value={scope} />
          {/* ── ② 项目（仅项目档） ── */}
          {scope === "project" && (
            <AssetProjectField
              activeProject={activeProject}
              onChangeProject={setProjectId}
              onUsePublic={() => {
                setScope("public");
              }}
              projectId={projectId}
              projects={projects}
            />
          )}
          {/* ── ③ 分类 + 子目录 ── */}
          <AssetCategorySubdirField
            category={category}
            idPrefix="asset"
            onCategoryChange={setCategory}
            onSubdirChange={setSubdir}
            subdirInvalid={subdirInvalid}
            subdirValue={subdir}
            title={scope === "project" ? "③ 选择分类与子目录" : "② 选择分类与子目录"}
          />
          <p className="bg-success/15 text-ink-body flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs">
            <Check aria-hidden className="text-success-strong size-4 shrink-0" />
            将连同完整生成参数一并入库，确保任何时候都能重新生成
          </p>
        </div>

        {pending && batchMode && <BatchProgress count={batchInfo.count} />}

        <div className="flex items-center justify-end gap-2.5">
          <Button className="rounded-lg px-4" onClick={props.onClose} size="xs" variant="outline">
            取消
          </Button>
          <Button
            className="rounded-lg px-4"
            disabled={!canSubmit || pending}
            onClick={submit}
            size="xs"
          >
            <FolderPlus aria-hidden className="size-4" data-icon="inline-start" />
            {addButtonLabel(pending, batchMode, batchInfo.count)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
