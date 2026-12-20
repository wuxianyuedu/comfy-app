"use client";

import type { ReactNode } from "react";
import {
  CircleAlert,
  Download,
  ExternalLink,
  Image as ImageIcon,
  MessageSquareText,
  Video,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { displayNameFromUrl } from "~/components/ui/media-drag-source";
import { MediaCompare } from "~/components/ui/media-compare";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { displayValue } from "~/lib/display-value";
import { downloadUrl } from "~/lib/browser-io";
import { safeFileNameSegment } from "~/lib/safe-name";
import { classifyModelTestError } from "./model-test-runs";
import { CopyTextButton } from "./CopyTextButton";
import { ModelTestMediaPreview } from "./ModelTestMediaPreview";
import type { useModelTest } from "./hooks/use-model-test";
import { ModelTestUsageReadout } from "./ModelTestUsageReadout";

export type ModelTestController = ReturnType<typeof useModelTest>;

export type ResultCardController = Pick<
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

/** 卡片外壳：白底细边 + 轻投影，标题行 = 图标 + 名称 + 右侧弱化说明或操作区。 */
export const Panel = ({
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
export const StatusChip = ({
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
export const EmptySlot = ({ children }: { children: ReactNode }) => {
  return (
    <div className="border-border bg-surface-1 text-ink-soft flex h-52 flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 text-center text-xs">
      {children}
    </div>
  );
};

/** 产物卡：按运行状态给预览形态（生成中进度环 / 完成预览 / 空占位）。 */
export const ResultCard = ({ c }: { c: ResultCardController }) => {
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
