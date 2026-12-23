"use client";

/* CanvasNode 错误面板的展示片段：头部行（状态徽标 / 重试 / 展开 / 复制）与展开后的
 * 结构化详情（校验错误、任务上下文、自动建议、请求参数、原始错误）。状态与复制
 * 控制器仍由 ErrorPanel 持有，这里只接收值与回调。 */
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import { Alert } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { ValidationErrorList } from "~/components/ui/validation-error-list";
import { copyFailureText } from "~/components/ui/use-copy-feedback";

/** JSON.stringify 的兜底形态：序列化失败（循环引用等）回落 `String()`。
 *  展示给用户的错误详情永不抛错。 */
export function jsonOrString(value: unknown, pretty = false): string {
  try {
    return pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function errorStatusLabel(errorStatus: CanvasNodeData["errorStatus"]): string {
  if (errorStatus === "TIMEOUT") {
    return "轮询超时";
  }
  if (errorStatus === "CANCELLED") {
    return "任务被取消";
  }
  return errorStatus ? "生成失败" : "未捕获异常";
}

function errorStatusSource(errorStatus: CanvasNodeData["errorStatus"]): string {
  return errorStatus ? `task ${errorStatus}` : "client";
}

type ErrorPanelHeaderProps = {
  canRetry: boolean;
  detailCopyFailed: boolean;
  errExpanded: boolean;
  errorStatus: CanvasNodeData["errorStatus"];
  kind: CanvasNodeData["kind"];
  onCopyDetail: () => void;
  onRetry: () => void;
  onToggleExpand: () => void;
  workflowName: CanvasNodeData["workflowName"];
};

/** 头部行：状态徽标 + 工作流名 + 重试 / 展开 / 复制动作。 */
export const ErrorPanelHeader = ({
  canRetry,
  detailCopyFailed,
  errExpanded,
  errorStatus,
  kind,
  onCopyDetail,
  onRetry,
  onToggleExpand,
  workflowName,
}: ErrorPanelHeaderProps) => (
  <div className="flex items-center justify-between gap-1.5">
    <Hint label={`${errorStatusLabel(errorStatus)} · ${errorStatusSource(errorStatus)}`}>
      <span className="text-danger-strong min-w-0 truncate font-medium">
        {errorStatusLabel(errorStatus)}
        <span className="text-danger-strong/60 ml-1">· {errorStatusSource(errorStatus)}</span>
      </span>
    </Hint>
    <div className="flex shrink-0 items-center gap-1">
      {kind === "workflow" && workflowName !== undefined && workflowName !== "" && (
        <Hint label="执行的工作流">
          <span className="border-destructive/15 bg-destructive/10 text-danger-strong/80 text-3xs rounded border px-1.5 py-0.5 font-mono">
            {/* 转型说明：CanvasNodeData 有 [key: string]: unknown
             * 索引签名，会在 JSX 读取时把 d.workflowName 放宽成
             * unknown。显式 String() 修好
             * ReactNode 兼容性，照顾少见的包裹联合。
             */}
            {String(workflowName)}
          </span>
        </Hint>
      )}
      {/* 用同一份参数重跑。仅当有 taskId（即任务真的跑过）且不是
       * 预检阶段的校验错误时才出现。用 Boolean() 包一层是为了让 TS
       * 满意 ——`d.errorContext?.request` 的类型是`unknown`。 */}
      {canRetry && (
        <Hint label="用相同参数重跑一次">
          <Button
            className="border-destructive/20 text-danger-strong/90 hover:bg-destructive/10 text-3xs h-auto rounded border px-1.5 py-0.5"
            onClick={onRetry}
            variant="outline"
          >
            ↻ 重试
          </Button>
        </Hint>
      )}
      <Hint accessibleName label={errExpanded ? "收起错误详情" : "展开错误详情"}>
        <Button
          className="border-destructive/20 text-danger-strong/90 hover:bg-destructive/10 text-3xs h-auto rounded border px-1.5 py-0.5"
          onClick={onToggleExpand}
          variant="outline"
        >
          {errExpanded ? "▲" : "▼"}
        </Button>
      </Hint>
      <Hint
        label={
          detailCopyFailed
            ? copyFailureText("下方展开区")
            : "复制错误详情到剪贴板（含 taskId 与请求参数）"
        }
      >
        <Button
          className="border-destructive/20 text-danger-strong/90 hover:bg-destructive/10 text-3xs h-auto rounded border px-1.5 py-0.5"
          onClick={onCopyDetail}
          variant="outline"
        >
          {detailCopyFailed ? "复制失败" : "⧉"}
        </Button>
      </Hint>
    </div>
  </div>
);

type ErrorPanelExpandedProps = {
  errorContext: CanvasNodeData["errorContext"];
  errorSuggestion: string | null;
  errText: string;
  hasCtx: boolean;
  onCopyTaskId: (text: string) => void;
  taskId: CanvasNodeData["taskId"];
  ts: string | null;
  validationErrors: CanvasNodeData["validationErrors"];
};

/** 展开态详情：校验错误 → 任务上下文 → 自动建议 → 请求参数 → 原始错误。 */
export const ErrorPanelExpanded = ({
  errorContext,
  errorSuggestion,
  errText,
  hasCtx,
  onCopyTaskId,
  taskId,
  ts,
  validationErrors,
}: ErrorPanelExpandedProps) => (
  <div className="nodrag nopan mt-1.5 flex flex-col gap-1.5">
    {/* 0) 结构化校验错误：精确指出哪个节点哪个字段 */}
    {(validationErrors?.length ?? 0) > 0 && (
      <div className="border-destructive/25 bg-destructive/10 rounded border px-2 py-1.5">
        <div className="text-danger-strong text-3xs mb-1 font-semibold">
          节点配置校验（{(validationErrors ?? []).length} 项）
        </div>
        <ValidationErrorList className="text-danger-strong/80" errors={validationErrors} />
      </div>
    )}
    {/* 1) 任务上下文：taskId（可点击复制）+ 时间 */}
    {hasCtx && (
      <div className="bg-canvas-deep border-destructive/15 text-3xs grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded border px-1.5 py-1">
        {taskId !== undefined && taskId !== "" && (
          <>
            <span className="text-danger-strong/60">taskId</span>
            {/* 悬停给纯文本 taskId 全文 + 点击复制的 affordance；点击仍走复制。 */}
            <Hint label={`${taskId}（点击复制）`}>
              <Button
                className="nodrag nopan text-danger-strong/90 hover:text-danger-strong h-auto min-w-0 truncate p-0 text-left font-mono font-normal hover:bg-transparent"
                onClick={() => {
                  onCopyTaskId(taskId);
                }}
                variant="ghost"
              >
                {taskId}
              </Button>
            </Hint>
          </>
        )}
        {ts !== null && ts !== "" && (
          <>
            <span className="text-danger-strong/60">时间</span>
            <TruncatedText className="text-danger-strong/80 truncate">{ts}</TruncatedText>
          </>
        )}
      </div>
    )}

    {/* 2) 自动建议 — 正则推断的纠错提示 */}
    {errorSuggestion !== null && errorSuggestion !== "" && (
      <Alert className="text-3xs block rounded px-2 py-1 leading-relaxed" variant="warning">
        <span className="mr-1 font-semibold">建议</span>
        {errorSuggestion}
      </Alert>
    )}

    {/* 3) 请求参数快照 */}
    {errorContext !== undefined && Boolean(errorContext.request) ? (
      <Disclosure
        className="text-danger-strong text-3xs hover:brightness-110"
        defaultOpen
        marker="caret"
        panelClassName="text-3xs"
        trigger="请求参数"
      >
        <pre className="bg-canvas-deep nodrag nopan border-destructive/15 text-danger-strong/85 text-3xs mt-1 max-h-40 overflow-auto rounded border p-1.5 font-mono leading-tight whitespace-pre-wrap">
          {typeof errorContext.request === "string"
            ? errorContext.request
            : jsonOrString(errorContext.request, true)}
        </pre>
      </Disclosure>
    ) : null}

    {/* 4) 原始错误详情（保持旧版的 <pre> 风格） */}
    <Disclosure
      className="text-danger-strong text-3xs hover:brightness-110"
      defaultOpen
      marker="caret"
      panelClassName="text-3xs"
      trigger="原始错误"
    >
      <pre className="bg-canvas-deep nodrag nopan border-destructive/15 text-danger-strong/85 text-3xs mt-1 max-h-40 overflow-auto rounded border p-1.5 font-mono leading-tight whitespace-pre-wrap">
        {errText}
      </pre>
    </Disclosure>
  </div>
);
