"use client";

/**
 * `AssetRegenerateSection` — 资产详情里的「按参数重新生成」区（FR-AL-04）：
 * 逐字段对照「快照里的值 → 将要使用的值」，并把同参数 / 换种子两份预填
 * 载荷交给页面接线（切到「测试模型」并套用既有预填通道）。
 */
import { ArrowRight, RefreshCw, Sparkles } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import type {
  AssetRegenerateFieldStatus,
  AssetRegeneratePlan,
  AssetRegeneratePrefill,
} from "~/lib/workshop/asset-regenerate";

const STATUS_TEXT: Record<AssetRegenerateFieldStatus, string> = {
  changed: "需重选",
  missing: "工作流缺失",
  same: "一致",
  unmatched: "接不上",
};

const STATUS_CLASS: Record<AssetRegenerateFieldStatus, string> = {
  changed: "bg-warning/15 text-warning-strong",
  missing: "bg-warning/15 text-warning-strong",
  same: "bg-success/15 text-success-strong",
  unmatched: "bg-warning/15 text-warning-strong",
};

export type AssetRegenerateSectionProps = {
  error?: string | null;
  loading?: boolean;
  onRegenerate?: ((payload: AssetRegeneratePrefill) => void) | undefined;
  /** 读取重生成计划失败时的重试出口。 */
  onRetry?: (() => void) | undefined;
  plan?: AssetRegeneratePlan | null;
};

export const AssetRegenerateSection = ({
  error = null,
  loading = false,
  onRegenerate,
  onRetry,
  plan = null,
}: AssetRegenerateSectionProps) => {
  if (error !== null) {
    return (
      <div
        className="border-warning/30 bg-warning/10 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
        role="alert"
      >
        <p className="text-warning-strong text-xs">读取重生成计划失败：{error}</p>
        {onRetry !== undefined && (
          <Button onClick={onRetry} size="xs" variant="outline">
            重试
          </Button>
        )}
      </div>
    );
  }
  if (loading) {
    return (
      <div aria-label="读取重生成计划中" className="flex flex-col gap-2" role="status">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }
  if (plan === null) {
    return null;
  }
  /* 不可直接重生成不再整区消失：给出原因与替代出口，别让人以为
   * 「参数完整」却没按钮。 */
  if (!plan.canRegenerate) {
    const reason =
      plan.unmatchedMessage ??
      plan.workflowMessage ??
      "当前工作流与快照对不上或缺少必要参数，无法直接 1:1 复现；可复制参数 JSON 手动重配，或到「测试模型」页重新选择工作流后再生成。";
    return (
      <div
        className="border-warning/30 bg-warning/10 flex flex-col gap-1.5 rounded-xl border p-3"
        data-component="asset-regenerate-unavailable"
      >
        <p className="text-ink-soft text-sm font-semibold">无法按参数直接重新生成</p>
        <p className="text-warning-strong text-xs" role="note">
          {reason}
        </p>
        {plan.workflowMessage !== null && plan.workflowMessage !== reason && (
          <p className="text-ink-fainter text-2xs">{plan.workflowMessage}</p>
        )}
      </div>
    );
  }
  const disabled = onRegenerate === undefined;
  return (
    <div
      className="border-border bg-subtle/40 flex flex-col gap-3 rounded-xl border p-3"
      data-component="asset-regenerate"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-soft text-sm font-semibold">按参数重新生成</p>
        <span className="text-ink-fainter text-2xs">将带入「测试模型」预填，确认后再点生成</span>
      </div>
      <p className="text-ink-fainter text-2xs">每行左侧为快照里的值，右侧为将要使用的值</p>
      <ul className="flex flex-col gap-1.5" data-testid="asset-regenerate-fields">
        {plan.fields.map((field) => (
          <li
            className="bg-surface-1 border-border-subtle flex flex-col gap-1 rounded-lg border px-2.5 py-2 text-xs"
            data-field-id={field.id}
            key={field.id}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-soft text-xs font-medium">{field.label}</span>
              <span
                className={cn(
                  "text-2xs shrink-0 rounded-full px-1.5 py-0.5 font-medium",
                  STATUS_CLASS[field.status],
                )}
              >
                {STATUS_TEXT[field.status]}
              </span>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-1.5">
              <span className="text-ink-muted text-2xs min-w-0 break-all">
                <span className="text-ink-fainter">快照：</span>
                {field.snapshotValue}
              </span>
              <ArrowRight aria-hidden className="text-ink-fainter mt-0.5 size-3.5 shrink-0" />
              <span className="text-ink-strong text-2xs min-w-0 break-all">
                <span className="text-ink-fainter">将使用：</span>
                {field.nextValue}
              </span>
            </div>
            {field.message !== undefined && field.status !== "unmatched" && (
              <p className="text-warning-strong text-2xs">{field.message}</p>
            )}
          </li>
        ))}
      </ul>
      {plan.unmatchedMessage !== null && (
        <p className="text-warning-strong text-xs" role="alert">
          {plan.unmatchedMessage}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="rounded-lg px-3"
          disabled={disabled}
          onClick={() => {
            onRegenerate?.(plan.prefill);
          }}
          size="xs"
        >
          <Sparkles aria-hidden className="size-4" data-icon="inline-start" />
          用此参数生成
        </Button>
        <Button
          className="rounded-lg px-3"
          disabled={disabled || plan.newSeedPrefill === null}
          onClick={() => {
            if (plan.newSeedPrefill !== null) {
              onRegenerate?.(plan.newSeedPrefill);
            }
          }}
          size="xs"
          variant="outline"
        >
          <RefreshCw aria-hidden className="size-4" data-icon="inline-start" />
          换种子再出一张
        </Button>
        {plan.newSeed !== null && (
          <span className="text-ink-fainter text-2xs">新种子：{plan.newSeed}</span>
        )}
      </div>
    </div>
  );
};
