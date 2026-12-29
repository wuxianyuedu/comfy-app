"use client";

import { useCallback, useEffect, useState } from "react";

import { useItemAction } from "~/components/ui/use-item-action";
import { errorText } from "~/lib/error-message";
import { fetchWorkshopWorkflows } from "~/lib/workshop/generation-client-workflows";
import {
  appendShotReworkHistory,
  workflowsForShotRework,
  type ShotReworkKind,
  type ShotReworkWorkflowLike,
} from "~/lib/workshop/shot-rework";
import type { Shot } from "~/lib/workshop/types";
import { narrowShotReworkHistory } from "../shot-rework-history";
import {
  awaitReworkTask,
  executeReworkTask,
  resolveRework,
  type ShotReworkOptions,
  type ShotReworkResult,
} from "./shot-rework-execute";

export type { ShotReworkOptions, ShotReworkResult } from "./shot-rework-execute";

/** 镜头定稿图的带修改重跑：局部重绘（蒙版 + 提示词）与放大 2× / 4×。
 *
 *  新任务带 `parentId = 原任务 id`、`mask`（已上传文件名）/ `upscaleFactor`，
 *  成功后把新图写回 `shot.imageUrl` 并追加一条 `reworkHistory`；原任务行不动。 */
export function useShotRework({
  onNotice,
  patchShot,
  projectId,
}: {
  onNotice?: ((message: string) => void) | undefined;
  patchShot: (id: string, patch: Partial<Shot>) => void;
  projectId: string;
}) {
  const itemAction = useItemAction();
  const [workflows, setWorkflows] = useState<Array<ShotReworkWorkflowLike>>([]);
  const [workflowsLoading, setWorkflowsLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Record<ShotReworkKind, string>>({
    "local-redraw": "",
    upscale: "",
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchWorkshopWorkflows()
      .then((rows) => {
        if (!alive) {
          return;
        }
        setWorkflows(
          rows.map((row) => ({
            category: row.category,
            id: row.id,
            modes: row.modes,
            name: row.name,
            ...(row.taskType === undefined ? {} : { taskType: row.taskType }),
          })),
        );
      })
      .catch((error_: unknown) => {
        if (alive) {
          setError(errorText(error_, "读取工作流库失败，暂时无法选择重绘 / 放大工作流"));
        }
      })
      .finally(() => {
        if (alive) {
          setWorkflowsLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  const inpaintWorkflows = workflowsForShotRework(workflows, "local-redraw");
  const upscaleWorkflows = workflowsForShotRework(workflows, "upscale");

  const workflowFor = useCallback(
    (kind: ShotReworkKind, preferred?: string): ShotReworkWorkflowLike | null => {
      const list = kind === "local-redraw" ? inpaintWorkflows : upscaleWorkflows;
      const preferredId = preferred ?? "";
      const wanted = preferredId === "" ? selectedIds[kind] : preferredId;
      return list.find((item) => item.id === wanted) ?? list[0] ?? null;
    },
    [inpaintWorkflows, selectedIds, upscaleWorkflows],
  );

  const reworkShot = useCallback(
    async (
      shot: Shot,
      kind: ShotReworkKind,
      options: ShotReworkOptions = {},
    ): Promise<ShotReworkResult> => {
      const fail = (message: string): ShotReworkResult => {
        setError(message);
        return { ok: false, taskId: "" };
      };
      if (itemAction.anyBusy) {
        return fail("已有一次局部重绘 / 放大在进行中，请等它完成");
      }
      const checked = resolveRework(shot, kind, options, workflowFor(kind, options.workflowId));
      if ("failure" in checked) {
        return fail(checked.failure);
      }
      const { resolved } = checked;
      const result = await itemAction.run(shot.id, async (): Promise<ShotReworkResult> => {
        setError(null);
        patchShot(shot.id, { status: "running" });
        try {
          const execution = await executeReworkTask({ onNotice, projectId, resolved, shot });
          patchShot(shot.id, { taskId: execution.taskId, status: "running" });
          const outcome = await awaitReworkTask(execution.taskId, shot.id, patchShot);
          const history = appendShotReworkHistory(narrowShotReworkHistory(shot.reworkHistory), {
            kind,
            parentTaskId: shot.taskId ?? "",
            taskId: execution.taskId,
            sourceImage: resolved.sourceImage,
            prompt: resolved.prompt,
            ...(execution.maskFile === null ? {} : { mask: execution.maskFile }),
            ...(execution.trace.maskRegion === undefined
              ? {}
              : { maskRegion: execution.trace.maskRegion }),
            ...(execution.trace.upscaleFactor === undefined
              ? {}
              : { upscaleFactor: execution.trace.upscaleFactor }),
            ...(outcome.imageUrl === undefined ? {} : { resultImage: outcome.imageUrl }),
          });
          patchShot(shot.id, {
            status: outcome.ok ? "done" : "failed",
            taskId: execution.taskId,
            reworkHistory: history,
            ...(outcome.imageUrl === undefined ? {} : { imageUrl: outcome.imageUrl }),
          });
          if (!outcome.ok) {
            setError(outcome.message ?? "重绘 / 放大失败");
          }
          return { ok: outcome.ok, taskId: execution.taskId };
        } catch (error_: unknown) {
          patchShot(shot.id, { status: "failed" });
          setError(errorText(error_, "局部重绘 / 放大失败"));
          return { ok: false, taskId: "" };
        }
      });
      return result ?? { ok: false, taskId: "" };
    },
    [itemAction, onNotice, patchShot, projectId, workflowFor],
  );

  return {
    busyShotId: itemAction.busyId,
    error,
    inpaintWorkflows,
    isBusy: itemAction.isBusy,
    reworkShot,
    selectWorkflow: (kind: ShotReworkKind, workflowId: string) => {
      setSelectedIds((prev) => ({ ...prev, [kind]: workflowId }));
    },
    selectedIds,
    upscaleWorkflows,
    workflowsLoading,
  };
}
