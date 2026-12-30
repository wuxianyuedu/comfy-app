"use client";
/* CanvasNode 的任务运行逻辑：挂载对账（useTaskReconcile）、runGenerate
 * （工作流分支，含轮询生命周期、下游自动孵化）与 retryGenerate。
 * 组件作用域闭包（d / patch / wfIO / React Flow setter）都经 args 显式传入。
 */
import { useState, type Dispatch, type SetStateAction } from "react";
import type { Edge, Node, XYPosition } from "@xyflow/react";
import {
  outputTargetKind,
  splitWorkflowIO,
  type WorkflowIOMap,
} from "~/components/studio/workflow/workflow-io";
import { type CanvasNodeData, defaultData } from "~/lib/project-canvas/canvas-types";
import type { CanvasNodePatch } from "./use-node-patch";
import { makeNodeId, placeCanvasNode } from "~/lib/project-canvas/canvas-helpers";
import {
  importOutputAsInput,
  startGenerate,
  pollTask,
  isTaskSuccess,
  type TaskResult,
} from "~/lib/project-canvas/canvas-api";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useScopedProjectId } from "~/components/studio/project-workspace/ProjectScope";
import { describeSampleProgress, type SampleProgressText } from "~/lib/progress";
import { setActiveTaskId } from "~/components/studio/project-canvas/active-task";
import { emitAppEvent } from "~/lib/app-events";
import { buildCanvasGeneratePayload } from "~/components/studio/project-canvas/CanvasNode/generate-payload";
import { loadEffectiveSeedMode } from "~/lib/workshop/mode-contract-source";
import { parseGenerateInput, type GenerateInput } from "~/lib/workflow/workflow-generate-input";
import { errorMessage } from "~/lib/error-message";
import { useTaskReconcile } from "./use-task-reconcile";
/** 导入产物失败就回落 null（调用处按「没有导入成功」分支处理）。 */
async function importOutputOrNull(localPath: string): Promise<string | null> {
  try {
    return await importOutputAsInput(localPath);
  } catch {
    return null;
  }
}
/** 成功产物自动孵化一个下游图片 / 视频节点并连到本节点输出句柄；返回 sinkId。 */
async function spawnDownstreamSink({
  base,
  d,
  id,
  result,
  screenToFlowPosition,
  setEdges,
  setNodes,
  wfIO,
}: {
  base: XYPosition;
  d: CanvasNodeData;
  id: string;
  result: TaskResult;
  screenToFlowPosition: (p: XYPosition) => XYPosition;
  setEdges: Dispatch<SetStateAction<Array<Edge>>>;
  setNodes: Dispatch<SetStateAction<Array<Node>>>;
  wfIO: WorkflowIOMap | null;
}): Promise<string> {
  const isVideoOut = outputTargetKind(wfIO ?? undefined, d.workflowTaskType) === "video";
  // 主输出 ioKey（自动连线用，必须与该节点渲染的 output 句柄 id 一致）
  const outIoKey = splitWorkflowIO(wfIO ?? undefined).outputs[0]?.ioKey ?? "output";
  const imported =
    !isVideoOut && result.mediaType !== "video" ? await importOutputOrNull(result.localPath) : null;
  const sinkData = isVideoOut
    ? Object.assign(defaultData("video"), {
        resultPath: result.localPath,
        resultMediaType: result.mediaType,
      })
    : Object.assign(defaultData("image"), {
        resultPath: result.localPath,
        resultMediaType: result.mediaType,
        inputImage: imported ?? null,
        mode: imported === null ? "txt2img" : "img2img",
      });
  /* 节点 id 由出口生成 —— 先在本地算一份，好让紧接着的自动连线用同一个 id。 */
  const nid = makeNodeId();
  setNodes((nds) =>
    placeCanvasNode({
      nodes: nds,
      id: nid,
      flowPosition: { x: base.x + 340, y: base.y },
      flow: { screenToFlowPosition },
      data: sinkData,
    }),
  );
  setEdges((eds) => [
    ...eds,
    {
      id: `e_${id}-${nid}`,
      source: id,
      sourceHandle: outIoKey,
      target: nid,
      targetHandle: "inputImage",
    },
  ]);
  return nid;
}

/** 成功结果的收口：picture 节点写回本节点，其余节点自动孵化下游并连线。 */
async function finishGenerateSuccess({
  d,
  getNode,
  id,
  patch,
  result,
  screenToFlowPosition,
  setEdges,
  setNodes,
  wfIO,
}: UseGenerateArgs & { result: TaskResult }): Promise<void> {
  if (d.kind === "picture") {
    const imported = await importOutputOrNull(result.localPath);
    patch({
      status: "done",
      resultPath: result.localPath,
      resultMediaType: result.mediaType,
      mediaPath: imported ?? result.localPath.split("/").pop() ?? "",
      mediaName: d.workflowName ?? "生成结果",
    });
    emitAppEvent("canvas:produce", {
      id,
      resultPath: result.localPath,
      resultMediaType: result.mediaType,
    });
    return;
  }
  let sinkId = d.workflowSinkId;
  if (sinkId === undefined || sinkId === "") {
    const cur = getNode(id);
    const base = cur?.position ?? { x: 0, y: 0 };
    sinkId = await spawnDownstreamSink({
      base,
      d,
      id,
      result,
      screenToFlowPosition,
      setEdges,
      setNodes,
      wfIO,
    });
  }
  patch({
    status: "done",
    resultPath: result.localPath,
    resultMediaType: result.mediaType,
    workflowSinkId: sinkId,
  });
  emitAppEvent("canvas:produce", {
    id,
    resultPath: result.localPath,
    resultMediaType: result.mediaType,
  });
}

export type UseGenerateArgs = {
  d: CanvasNodeData;
  getNode: (id: string) => Node | undefined;
  id: string;
  patch: (p: CanvasNodePatch) => void;
  /** 屏幕坐标 → 画布坐标（`useReactFlow().screenToFlowPosition`）——
   *  自动孵化下游节点时由出口用它换算落点。 */
  screenToFlowPosition: (p: XYPosition) => XYPosition;
  setEdges: Dispatch<SetStateAction<Array<Edge>>>;
  setNodes: Dispatch<SetStateAction<Array<Node>>>;
  wfIO: WorkflowIOMap | null;
  /** 工作流当前生效的模式（落点覆盖按它归属，`source.mode:<模式>`）。 */
  wfMode?: string | null;
  /** 作者在工作流库配的「对外参数 → 节点端口」映射（paramMap.source）。 */
  wfParamMap?: Record<string, unknown> | null;
};

export function useGenerate({
  id,
  d,
  patch,
  wfIO,
  wfParamMap,
  wfMode,
  setNodes,
  setEdges,
  getNode,
  screenToFlowPosition,
}: UseGenerateArgs) {
  const scopedProjectId = useScopedProjectId();
  /* 轮询期间最新一拍的进度明细（步数 / 已用 / 预估剩余 / 速度）。 */
  const [progressDetail, setProgressDetail] = useState<SampleProgressText | null>(null);
  useTaskReconcile({
    patch,
    status: d.status,
    taskId: typeof d.taskId === "string" ? d.taskId : "",
  });

  /* ── 图片 / 视频生成 ── */
  const runGenerate = async () => {
    // ── 用户上传的工作流节点：跑选中的 WorkflowTemplate ──
    if (
      d.kind === "workflow" ||
      ((d.kind === "image" || d.kind === "video" || d.kind === "picture") &&
        d.workflowId !== undefined &&
        d.workflowId !== "")
    ) {
      if (d.workflowId === undefined || d.workflowId === "") {
        patch({ error: "请先选择工作流", status: "error" });
        return;
      }
      /* 同时把进度重置为 0，好让水填充覆盖层从底部起步。 */
      patch({ status: "running", progress: 0 });
      setProgressDetail(null);
      /* 把 `payload` 提到外层，好让 catch 块也能把请求快照进 errorContext。 */
      let payload: GenerateInput | null = null;
      try {
        /* seed 四态兜底：取该模式生效契约的 seedMode，节点没现选时用它。 */
        const contractSeedMode = await loadEffectiveSeedMode(wfMode);
        payload = buildCanvasGeneratePayload({
          d,
          wfIO,
          wfParamMap,
          wfMode,
          projectId: scopedProjectId ?? getActiveId(),
          contractSeedMode,
        });
        const taskId = await startGenerate(payload);
        patch({ taskId });
        setActiveTaskId(taskId, id);
        const result = await pollTask(taskId, undefined, (snap) => {
          patch({ progress: snap.pct });
          setProgressDetail(describeSampleProgress(snap, Date.now()));
        });
        if (isTaskSuccess(result)) {
          await finishGenerateSuccess({
            d,
            getNode,
            id,
            patch,
            result,
            screenToFlowPosition,
            setEdges,
            setNodes,
            wfIO,
          });
        } else {
          patch({
            status: "error",
            error: result.error,
            taskId: result.taskId,
            errorStatus: result.status,
            ...(result.validationErrors === undefined
              ? {}
              : { validationErrors: result.validationErrors }),
            errorContext: {
              request: result.params ?? payload,
              timestamp: new Date().toISOString(),
            },
          });
        }
      } catch (error: unknown) {
        patch({
          status: "error",
          error: errorMessage(error, "生成失败"),
          errorContext: {
            request: payload,
            timestamp: new Date().toISOString(),
          },
        });
      }
      return;
    }

    /* 内置模板已移除：画布上的生图 / 生视频节点与自定义工作流节点走同一条
     *  「工作流库工作流」分支。没有选中工作流时给出可行动的指引。 */
    patch({ error: "请先选择工作流（工作流库模型）", status: "error" });
  };

  /* 错误面板重试：用记录在错误上下文里的 payload 重跑任务。 */
  const retryGenerate = async (req: unknown) => {
    /* 这一份 `req` 是**外部输入**：来自节点 errorContext.request，源头是任务行 `params`
     * 列存下的载荷，跨过入参演进；预检用服务端那一个 generateInputSchema。 */
    const parsed = parseGenerateInput(req);
    if (!parsed.ok) {
      patch({
        status: "error",
        error: parsed.message,
        errorContext: { request: req, timestamp: new Date().toISOString() },
      });
      return;
    }
    try {
      patch({ status: "running" });
      setProgressDetail(null);
      const taskId = await startGenerate(parsed.input);
      patch({ taskId });
      setActiveTaskId(taskId, id);
      const result = await pollTask(taskId, undefined, (snap) => {
        patch({ progress: snap.pct });
        setProgressDetail(describeSampleProgress(snap, Date.now()));
      });
      if (isTaskSuccess(result)) {
        patch({
          status: "done",
          resultPath: result.localPath,
          resultMediaType: result.mediaType,
        });
      } else {
        patch({
          status: "error",
          error: result.error,
          taskId: result.taskId,
          errorStatus: result.status,
          ...(result.validationErrors === undefined
            ? {}
            : { validationErrors: result.validationErrors }),
          errorContext: {
            request: result.params ?? req,
            timestamp: new Date().toISOString(),
          },
        });
      }
    } catch (error: unknown) {
      patch({
        status: "error",
        error: errorMessage(error, "生成失败"),
        errorContext: {
          request: req,
          timestamp: new Date().toISOString(),
        },
      });
    }
  };

  return { progressDetail, runGenerate, retryGenerate };
}
