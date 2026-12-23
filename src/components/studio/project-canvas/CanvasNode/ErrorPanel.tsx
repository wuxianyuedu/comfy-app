"use client";

/* CanvasNode 的可折叠错误面板：负责 errExpanded 开关状态 + shouldAutoExpand /
 * errorSuggestion 推导，并渲染整个面板骨架（头部与展开详情由 ErrorPanelParts 承载）。
 * 父组件无条件渲染；非可见错误态时在 hooks 之后返回 null，使展开状态的生命周期
 * 与拆分前内联 JSX 一致（隐藏期间保留，running/idle 切换时重置）。 */
import { useMemo, useState } from "react";
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import { Icon } from "~/components/ui/icon";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import { formatLocalStamp } from "~/lib/time-format";
import { adviseOnError, shouldAutoExpandError } from "~/lib/comfyui/error-advice";
import { ErrorPanelExpanded, ErrorPanelHeader, jsonOrString } from "./ErrorPanelParts";

type ErrorPanelProps = {
  error: CanvasNodeData["error"];
  errorContext: CanvasNodeData["errorContext"];
  errorStatus: CanvasNodeData["errorStatus"];
  kind: CanvasNodeData["kind"];
  nodeId: string;
  /* 复用上次记录的 payload 重新跑一遍（见 use-generate 的 retryGenerate）。 */
  onRetry: (req: unknown) => void;
  status: CanvasNodeData["status"];
  taskId: CanvasNodeData["taskId"];
  validationErrors: CanvasNodeData["validationErrors"];
  workflowId: CanvasNodeData["workflowId"];
  workflowName: CanvasNodeData["workflowName"];
};

function resolveErrText(error: ErrorPanelProps["error"]): string {
  const raw = error;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed && trimmed !== "[object Object]" && trimmed !== "[unserializable error]") {
      return trimmed;
    }
    return "(no error detail)";
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (raw !== undefined && typeof raw === "object") {
    return jsonOrString(raw, true);
  }
  return "(no error detail)";
}

function resolveErrorTs(errorContext: ErrorPanelProps["errorContext"]): string | null {
  const rawTs = errorContext?.timestamp;
  if (rawTs === undefined || rawTs === "") {
    return null;
  }
  const dt = new Date(rawTs);
  return Number.isNaN(dt.getTime()) ? rawTs : formatLocalStamp(dt);
}

function errorPanelDerived({
  error,
  errorContext,
  errorSuggestion,
  taskId,
  validationErrors,
}: {
  error: ErrorPanelProps["error"];
  errorContext: ErrorPanelProps["errorContext"];
  errorSuggestion: string | null;
  taskId: ErrorPanelProps["taskId"];
  validationErrors: ErrorPanelProps["validationErrors"];
}) {
  const ts = resolveErrorTs(errorContext);
  const hasCtx =
    Boolean(taskId) || Boolean(ts) || Boolean(errorContext?.request) || Boolean(errorSuggestion);
  const hasVisibleError =
    (error !== undefined && error !== "") || (validationErrors?.length ?? 0) > 0;
  const canRetry = Boolean(errorContext?.request) && taskId !== undefined && taskId !== "";
  return { canRetry, hasCtx, hasVisibleError, ts };
}

function errorCopyPayload({
  error,
  errorContext,
  errorStatus,
  nodeId,
  taskId,
  validationErrors,
  workflowId,
  workflowName,
}: Pick<
  ErrorPanelProps,
  | "error"
  | "errorContext"
  | "errorStatus"
  | "nodeId"
  | "taskId"
  | "validationErrors"
  | "workflowId"
  | "workflowName"
>): string {
  return JSON.stringify(
    {
      nodeId,
      workflowId: workflowId ?? null,
      workflowName: workflowName ?? null,
      taskId: taskId ?? null,
      errorStatus: errorStatus ?? null,
      validationErrors: validationErrors ?? null,
      error: typeof error === "string" ? error : jsonOrString(error),
      request: errorContext?.request ?? null,
      ts: errorContext?.timestamp ?? new Date().toISOString(),
    },
    null,
    2,
  );
}

const ErrorPanelCollapsedSummary = ({
  errExpanded,
  error,
  validationErrors,
}: {
  errExpanded: boolean;
  error: ErrorPanelProps["error"];
  validationErrors: ErrorPanelProps["validationErrors"];
}) => (
  <>
    {/* 收起态摘要：只给原始错误串。保持
     * 既有的单行行为，不需要完整上下文的用户
     * 就不用占竖向空间。 */}
    {!errExpanded && (validationErrors?.length ?? 0) > 0 && (
      <p className="nodrag nopan text-danger-strong text-3xs mt-1 font-medium">
        发现 {(validationErrors ?? []).length} 项节点配置错误（点击 ▼ 查看明细）
      </p>
    )}
    {!errExpanded && (
      <p className="nodrag nopan text-danger-strong/80 text-3xs mt-1 line-clamp-2 wrap-break-word">
        {typeof error === "string"
          ? clampText(error.replaceAll("\n", ""), {
              maxLength: INLINE_SNIPPET_MAX,
              marker: "",
            })
          : "（点击 ▼ 展开查看完整错误）"}
      </p>
    )}
  </>
);

export const ErrorPanel = ({
  nodeId,
  kind,
  status,
  error,
  errorStatus,
  errorContext,
  validationErrors,
  taskId,
  workflowId,
  workflowName,
  onRetry,
}: ErrorPanelProps) => {
  /* 错误面板状态 —— 默认收起（只有一行摘要），可展开查看后端原始错误
   * （含 ComfyUI traceback）。每次新运行开始时重置为收起，下一次失败以干净
   * 状态呈现。错误信息出现 ComfyUI 的 "Node X not found" / "OOM" /
   * "Cannot find model" / 5xx 形态时面板自动展开，让可行动的上下文
   * （taskId、请求 payload、建议）直接可见。 */
  const [errExpanded, setErrExpanded] = useState(false);
  /* 每次新运行开始时重置为收起（渲染期间调整，
   * React 19 模式）。 */
  const [prevStatus, setPrevStatus] = useState(status);
  if (status !== prevStatus) {
    setPrevStatus(status);
    if (status === "running" || status === "idle") {
      setErrExpanded(false);
    }
  }

  /* 结构化 / 可行动的错误上自动展开，好让建议 +
   * 请求 payload 区不用多点一次就看得见。 */
  const shouldAutoExpand = shouldAutoExpandError(error, validationErrors?.length ?? 0);
  /* 可行动错误上自动展开（渲染期间调整，React 19
   * 模式）。 */
  const [prevErrCtx, setPrevErrCtx] = useState(`${status}|${shouldAutoExpand}`);
  const errCtx = `${status}|${shouldAutoExpand}`;
  if (errCtx !== prevErrCtx) {
    setPrevErrCtx(errCtx);
    if (status === "error" && shouldAutoExpand) {
      setErrExpanded(true);
    }
  }

  /* 两枚复制按钮的成败反馈（规范 16 §16.2.4.43）：详情那枚失败时改口（旁边
   * 就是可手动选中的原文，说一句「复制失败」比静默有用）；taskId 那枚**显式
   * 静默** —— 它本身就是一段可见文本，点它只是省一次选中。 */
  const [detailCopyFailed, setDetailCopyFailed] = useState(false);
  const copyDetail = useCopyFeedback({
    onSuccess: () => {
      setDetailCopyFailed(false);
    },
    onFailure: () => {
      setDetailCopyFailed(true);
    },
  });
  const copyTaskId = useCopyFeedback({ onFailure: "silent" });

  /* 对错误文本做模式匹配，给出一行可行动的提示。
   * 认不出失败形态时返回 null（UI 保留通用的原始错误块，
   * 而不是编造不靠谱的建议）。 */
  const errorSuggestion: string | null = useMemo(() => adviseOnError(error), [error]);

  const errText = resolveErrText(error);
  const derived = errorPanelDerived({
    error,
    errorContext,
    errorSuggestion,
    taskId,
    validationErrors,
  });
  const { canRetry, hasCtx, hasVisibleError, ts } = derived;

  /* 节点没在显示可行动错误时整体隐藏。放在 hooks 之后
   * （而不是在父级拦住挂载），好让展开 / 重置生命周期
   * 每次渲染都跑一遍，与原来的
   * 内联块完全一致。 */
  if (status !== "error" || !hasVisibleError) {
    return null;
  }

  return (
    <div className="nodrag nopan border-destructive/30 bg-destructive/6 text-2xs border-t px-3 py-2">
      <div className="flex items-start gap-1.5">
        <Icon className="text-danger-strong mt-px shrink-0" name="alert" size={12} />
        <div className="min-w-0 flex-1">
          <ErrorPanelHeader
            canRetry={canRetry}
            detailCopyFailed={detailCopyFailed}
            errExpanded={errExpanded}
            errorStatus={errorStatus}
            kind={kind}
            onCopyDetail={() => {
              copyDetail(
                errorCopyPayload({
                  error,
                  errorContext,
                  errorStatus,
                  nodeId,
                  taskId,
                  validationErrors,
                  workflowId,
                  workflowName,
                }),
              );
            }}
            onRetry={() => {
              onRetry(errorContext?.request);
            }}
            onToggleExpand={() => {
              setErrExpanded((value) => !value);
            }}
            workflowName={workflowName}
          />

          <ErrorPanelCollapsedSummary
            errExpanded={errExpanded}
            error={error}
            validationErrors={validationErrors}
          />

          {errExpanded && (
            <ErrorPanelExpanded
              errorContext={errorContext}
              errorSuggestion={errorSuggestion}
              errText={errText}
              hasCtx={hasCtx}
              onCopyTaskId={(text) => {
                copyTaskId(text);
              }}
              taskId={taskId}
              ts={ts}
              validationErrors={validationErrors}
            />
          )}
        </div>
      </div>
    </div>
  );
};
