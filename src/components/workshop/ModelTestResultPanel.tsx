"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

// ── 「测试模型能力」右栏面板（产物 / 分节点进度 / 请求与响应）────────────────
// 从 ModelTestView 拆出的纯展示面板（§17 第③层：只渲染 + 上抛，不做取数 /
// IO）。三种运行状态各有视觉形态：生成中（进度环 + 徽标）、完成（产物预览 +
// 外链）、空闲（占位说明）；失败告警在中栏，右栏保留日志与请求现场。

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  CircleAlert,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Maximize2,
  MessageSquareText,
  ScrollText,
  Video,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Disclosure } from "~/components/ui/disclosure";
import { displayNameFromUrl } from "~/components/ui/media-drag-source";
import { MediaCompare } from "~/components/ui/media-compare";
import { FieldLabel } from "~/components/ui/field";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { displayValue } from "~/lib/display-value";
import { downloadUrl } from "~/lib/browser-io";
import { safeFileNameSegment } from "~/lib/safe-name";
import { formatClock } from "~/lib/time-format";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";
import { classifyModelTestError } from "./model-test-runs";
import { CollapsiblePanel } from "./CollapsiblePanel";
import { CopyTextButton } from "./CopyTextButton";
import { ModelTestMediaPreview } from "./ModelTestMediaPreview";
import type { useModelTest } from "./hooks/use-model-test";
import { RequestDetailSection } from "./ModelTestRequestDetail";
import { TaskProgressPanel } from "./TaskProgressPanel";
import { ModelTestUsageReadout } from "./ModelTestUsageReadout";

type ModelTestController = ReturnType<typeof useModelTest>;
type ResultCardController = Pick<
  ModelTestController,
  | "error"
  | "generating"
  | "openBusy"
  | "openResultInBrowser"
  | "referenceImages"
  | "result"
  | "responseRows"
  | "usage"
  | "workflowProgress"
>;
type ResultPanelController = ResultCardController &
  Pick<ModelTestController, "generatingSince" | "requestRows" | "taskLogs">;

/** 卡片外壳：白底细边 + 轻投影，标题行 = 图标 + 名称 + 右侧弱化说明或操作区。 */
const Panel = ({
  action,
  children,
  className,
  hint,
  icon,
  title,
}: {
  /** 标题行右侧的操作区（给了就顶掉 hint 的位置）。 */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  hint?: string;
  icon: ReactNode;
  title: string;
}) => {
  return (
    <section
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm",
        className,
      )}
    >
      <div className="flex items-center gap-1.5">
        <span className="text-primary-strong [&_svg]:size-3.5">{icon}</span>
        <span className="text-sm font-semibold">{title}</span>
        {action === undefined ? (
          hint !== undefined &&
          hint !== "" && (
            <TruncatedText className="text-2xs text-ink-muted ml-auto min-w-0 truncate font-normal">
              {hint}
            </TruncatedText>
          )
        ) : (
          <div className="ml-auto flex items-center gap-2">{action}</div>
        )}
      </div>
      {children}
    </section>
  );
};

/** 状态徽标：完成 / 生成中 / 待生成 / 失败 / 已取消。 */
const StatusChip = ({
  state,
  text,
}: {
  state: "cancelled" | "done" | "error" | "generating" | "idle";
  text: string;
}) => {
  return (
    <span
      className={cn(
        "ml-auto flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-2xs font-semibold",
        state === "done" && "bg-success/10 text-success-strong",
        state === "generating" && "bg-warning/10 text-warning-strong",
        state === "cancelled" && "bg-warning/10 text-warning-strong",
        state === "error" && "bg-destructive/10 text-destructive",
        state === "idle" && "bg-subtle text-ink-muted",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          state === "done" && "bg-success",
          state === "generating" && "bg-warning-strong",
          state === "cancelled" && "bg-warning-strong",
          state === "error" && "bg-destructive",
          state === "idle" && "bg-muted-foreground/60",
        )}
      />
      {text}
    </span>
  );
};

/** 空态占位：虚线框 + 说明，告诉用户这里会出现什么。 */
const EmptySlot = ({ children }: { children: ReactNode }) => {
  return (
    <div className="border-border bg-surface-1 text-ink-soft flex h-52 flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 text-center text-xs">
      {children}
    </div>
  );
};

/** 本地工作流任务的执行日志（与工作流库「就地运行」同一份 SSE log 流）。
 *  自动滚动开启时，新日志到达即滚到底部 —— 任务卡住时，最后几行直接指到停在
 *  哪个节点；关掉后视图停在用户翻到的位置（#4743）。 */
const TaskLogSection = ({
  autoscroll,
  logs,
}: {
  autoscroll: boolean;
  logs: Array<TaskLogEntry>;
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  /* 日志逐行的时间在行数据里派生一次：SSE 日志随任务跑持续追加，逐行格式化会
   * 在每次父渲染重复一遍（#5290）。 */
  const rows = useMemo(
    () => logs.map((entry, index) => ({ entry, index, clock: formatClock(entry.t) })),
    [logs],
  );
  useEffect(() => {
    if (!autoscroll) {
      return;
    }
    boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight });
  }, [autoscroll, logs]);
  return (
    <div
      /* 流式日志是 live log（#5711）：role="log" + polite 让读屏只播报**新增行**；
       * aria-relevant="additions" 明确排除「改写 / 删除历史行」的播报 —— 逐行
       * key 稳定、React 只追加，历史行不会被整屏重读。关掉自动滚动只停 scrollTo，
       * 不改 live 语义、也不移焦点（用户的上翻位置不被抢走）。 */
      aria-label="执行日志"
      aria-live="polite"
      aria-relevant="additions"
      className="border-border bg-surface-1 max-h-72 overflow-y-auto rounded-lg border"
      ref={boxRef}
      role="log"
    >
      {rows.map(({ entry, index, clock }) => (
        <div
          className="text-2xs flex items-start gap-2 px-3 py-1 font-mono"
          key={`${String(entry.t)}-${String(index)}`}
        >
          <span className="text-ink-muted shrink-0 tabular-nums">{clock}</span>
          <span
            className={cn(
              "w-11 shrink-0 font-semibold",
              entry.level === "error"
                ? "text-destructive"
                : entry.level === "warn"
                  ? "text-warning-strong"
                  : entry.level === "success"
                    ? "text-success-strong"
                    : "text-primary-strong",
            )}
          >
            {entry.level}
          </span>
          <span className="text-ink min-w-0 flex-1 break-all whitespace-pre-wrap">{entry.msg}</span>
        </div>
      ))}
    </div>
  );
};

/** 产物卡：按运行状态给预览形态（生成中进度环 / 完成预览 / 空占位）。 */
const ResultCard = ({ c }: { c: ResultCardController }) => {
  const cancelled = c.error !== null && classifyModelTestError(c.error) === "已取消";
  const state = c.generating
    ? "generating"
    : cancelled
      ? "cancelled"
      : c.error === null
        ? c.result === null
          ? "idle"
          : "done"
        : "error";
  const latestResponse = c.responseRows.at(-1);
  const resultUrl = c.result !== null && c.result.kind !== "chat" ? c.result.url : null;
  const kindIcon =
    c.result?.kind === "video" ? (
      <Video className="text-ink-muted/60 size-8" />
    ) : c.result?.kind === "chat" ? (
      <MessageSquareText className="text-ink-muted/60 size-8" />
    ) : (
      <ImageIcon className="text-ink-muted/60 size-8" />
    );
  return (
    <Panel icon={<ImageIcon />} title="产物">
      <div className="flex items-center gap-2">
        <span className="text-2xs text-ink-muted">状态</span>
        <StatusChip
          state={state}
          text={
            state === "generating"
              ? "生成中"
              : state === "done"
                ? "生成完成"
                : state === "cancelled"
                  ? "已取消"
                  : state === "error"
                    ? "执行失败"
                    : "待生成"
          }
        />
      </div>

      {latestResponse !== undefined && (
        <dl className="text-2xs grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-ink-muted">端点</dt>
          <dd className="break-all">{latestResponse.endpoint}</dd>
          <dt className="text-ink-muted">耗时</dt>
          <dd className="tabular-nums">
            {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据 */}
            {latestResponse.durationMs === undefined
              ? displayValue(latestResponse.durationMs)
              : `${String(latestResponse.durationMs)} ms`}
          </dd>
          <dt className="text-ink-muted">HTTP</dt>
          <dd className="tabular-nums">{displayValue(latestResponse.status)}</dd>
        </dl>
      )}

      {c.usage !== null && <ModelTestUsageReadout usage={c.usage} />}

      {c.result === null ? (
        c.generating ? (
          <div className="border-border bg-surface-1 flex h-56 flex-col items-center justify-center gap-3 rounded-lg border">
            <span className="relative inline-flex size-12 items-center justify-center">
              <Spinner className="text-primary-strong size-12" />
              <span className="text-2xs text-primary-strong absolute font-semibold tabular-nums">
                {c.workflowProgress === null ? "" : `${Math.floor(c.workflowProgress.pct)}%`}
              </span>
            </span>
            <span className="text-ink-soft text-xs">
              {c.workflowProgress?.label !== undefined && c.workflowProgress.label !== ""
                ? c.workflowProgress.label
                : "正在生成 · 产物就绪后自动展示"}
            </span>
          </div>
        ) : (
          <EmptySlot>
            {state === "error" || state === "cancelled" ? (
              <CircleAlert
                className={cn(
                  "size-8",
                  state === "error" ? "text-destructive" : "text-warning-strong",
                )}
              />
            ) : (
              kindIcon
            )}
            {state === "error" ? c.error : "生成完成后在这里展示产物，点开可进查看器缩放"}
          </EmptySlot>
        )
      ) : c.result.kind === "chat" ? (
        <div className="border-border bg-surface-1 overflow-hidden rounded-lg border">
          <div className="max-h-96 overflow-auto">
            <pre className="text-2xs text-ink p-4 font-mono whitespace-pre-wrap">
              {c.result.text}
            </pre>
            <div className="border-border/60 flex justify-end border-t px-4 py-2">
              <CopyTextButton label="复制回复" text={c.result.text} />
            </div>
          </div>
        </div>
      ) : c.result.kind === "image" && c.referenceImages.length > 0 ? (
        /* 图像编辑的「原图 vs 结果」对比（三档可切）：本次提交用的参考图就是原图候选，
         * 第一张为默认；视频与对话不给这一档（没有可对齐的静态原图口径）。 */
        <div className="border-border bg-surface-1 rounded-lg border p-3">
          <MediaCompare
            after={c.result.url}
            before={c.referenceImages.map((src, index) => ({
              label: `原图 ${index + 1}`,
              src,
            }))}
          />
        </div>
      ) : (
        <div className="border-border bg-surface-1 overflow-hidden rounded-lg border">
          <ModelTestMediaPreview
            alt="生成结果"
            className="max-h-96 w-full object-contain"
            kind={c.result.kind}
            src={c.result.url}
            zoomable
          />
        </div>
      )}

      {c.result !== null && c.result.kind !== "chat" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="text-primary-strong h-auto px-0 text-xs"
            disabled={c.openBusy}
            onClick={() => {
              if (resultUrl !== null) {
                void c.openResultInBrowser(resultUrl);
              }
            }}
            size="sm"
            variant="ghost"
          >
            <ExternalLink className="size-3.5" data-icon="inline-start" />
            打开原始产物（系统浏览器）
          </Button>
          <Button
            className="h-auto px-0 text-xs"
            disabled={resultUrl === null}
            onClick={() => {
              if (resultUrl !== null) {
                const filename =
                  safeFileNameSegment(displayNameFromUrl(resultUrl)) ||
                  `model-test-${c.result?.kind ?? "result"}`;
                downloadUrl(resultUrl, filename);
              }
            }}
            size="sm"
            variant="ghost"
          >
            <Download className="size-3.5" data-icon="inline-start" />
            下载
          </Button>
        </div>
      )}
    </Panel>
  );
};

/** 日志卡（中栏，#4743）：整行标题是可折叠开关（状态持久化），折叠只留一行；
 *  展开后是「自动滚动 / 大屏查看」操作行 + 日志列表。渲染在中栏（右栏太窄，
 *  等宽字体行频繁截断）。 */
export const LogsCard = ({
  failed,
  logs,
  onOpenScreen,
}: {
  /** 运行失败：即使没有日志行也留一句看现场的提示。缺省按未失败处理。 */
  failed?: boolean;
  logs: Array<TaskLogEntry>;
  /** 打开「大屏查看日志」弹窗；不传 = 当前没有可看的任务（按钮不出现）。 */
  onOpenScreen?: () => void;
}) => {
  const [autoscroll, setAutoscroll] = useState(true);
  const hasLogs = logs.length > 0;
  return (
    <CollapsiblePanel
      hint={hasLogs ? `最近 ${String(logs.length)} 行` : "点「生成」后实时显示"}
      icon={<ScrollText />}
      storageKey="workshop:model-test-logs-collapse:v1"
      title="执行日志"
    >
      <div className="flex flex-wrap items-center gap-2">
        <FieldLabel className="text-ink-muted text-2xs flex cursor-pointer items-center gap-1.5 select-none">
          <Checkbox
            checked={autoscroll}
            className="accent-primary size-3.5 cursor-pointer"
            onCheckedChange={(checked) => {
              setAutoscroll(checked === true);
            }}
          />
          自动滚动
        </FieldLabel>
        {onOpenScreen !== undefined && (
          <Button
            className="text-ink-muted hover:bg-subtle hover:text-ink-strong text-2xs h-auto rounded-md px-2 py-1"
            onClick={onOpenScreen}
            size="sm"
            variant="ghost"
          >
            <Maximize2 className="size-3" data-icon="inline-start" />
            大屏查看
          </Button>
        )}
      </div>
      {hasLogs ? (
        <TaskLogSection autoscroll={autoscroll} logs={logs} />
      ) : (
        <p className="text-ink-soft text-xs leading-relaxed">
          {failed === true
            ? "运行失败 —— 没有捕获到日志行，请查看上方的失败原因。"
            : "还没有运行日志 —— 点「生成」后会实时显示在这里。"}
        </p>
      )}
    </CollapsiblePanel>
  );
};

/** 右栏整体：产物 / 分节点进度（#4811，原在中栏）/ 请求与响应（执行日志在中栏）。 */
export const ModelTestResultPanel = ({
  c,
  excerptPretty,
  onExcerptPretty,
}: {
  c: ResultPanelController;
  excerptPretty: boolean;
  onExcerptPretty: (pretty: boolean) => void;
}) => {
  const hasDetails = c.requestRows.length > 0 || c.responseRows.length > 0;
  return (
    /* max-h 与中/左栏同口径（ISSUE #4983/#4991）：右栏也封顶在显示区域高度，
     * 超出在栏内滚动——三栏都不把页面撑出滚动条。 */
    <div className="flex h-fit w-full shrink-0 flex-col gap-4 xl:max-h-[calc(100dvh-96px)] xl:w-80 xl:overflow-y-auto">
      <ResultCard c={c} />
      {/* 分节点进度可视化（#4811：从中栏挪到右栏「请求」原来的位置）：解析执行日志
          里的 comfy-cli progress/executing 事件按节点出条（#4743）；无进度事件
          （对话 / API 中继）不渲染。 */}
      <TaskProgressPanel logs={c.taskLogs} />
      {/* 请求 / 响应是调试现场，默认折叠成一个「查看请求 / 响应」入口（本轮：此前
          它常驻占掉右栏大半屏，把作为最终目标的产物挤成小块）。展开后才出读数。 */}
      {hasDetails ? (
        <Disclosure
          className="text-ink text-xs font-semibold"
          defaultOpen={false}
          marker="chevron"
          panelClassName="mt-3 flex flex-col gap-4"
          rootClassName="border-border bg-surface flex flex-col gap-1 rounded-xl border p-4 shadow-sm"
          trigger="查看请求 / 响应"
        >
          {c.requestRows.length > 0 && (
            <RequestDetailSection
              excerptPretty={excerptPretty}
              generating={c.generating}
              generatingSince={c.generatingSince}
              onExcerptPretty={onExcerptPretty}
              rows={c.requestRows}
              sent={c.generating || c.responseRows.length > 0}
              variant="request"
            />
          )}
          {c.responseRows.length > 0 && (
            <RequestDetailSection
              excerptPretty={excerptPretty}
              generating={c.generating}
              generatingSince={c.generatingSince}
              onExcerptPretty={onExcerptPretty}
              rows={c.responseRows}
              variant="response"
            />
          )}
        </Disclosure>
      ) : (
        !c.generating && (
          <p className="text-ink-soft text-xs leading-relaxed">
            生成后这里保留请求与响应读数，可展开「查看请求 / 响应」核对。
          </p>
        )
      )}
    </div>
  );
};
