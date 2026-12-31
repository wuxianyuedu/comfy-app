"use client";

import { Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { SelectChip } from "~/components/ui/select-chip";
import { fixed } from "~/lib/number-format";
import type { ModelTestRun } from "./model-test-runs";
import { CHAT_PARAMETER_KEYS } from "./model-test-run-values";
import { formatUsageSummary } from "./model-test-usage";

function durationText(ms: number): string {
  return ms < 1000 ? `${String(ms)} ms` : `${fixed(ms / 1000, ms < 10_000 ? 1 : 0)} s`;
}

/** 运行摘要：耗时、Token 用量、参数项数与参考图张数。 */
export function runMetaText(run: ModelTestRun): string {
  const usageText = formatUsageSummary(run.usage);
  const paramCount =
    Object.keys(run.values).filter((key) => key !== "seed-mode").length +
    Object.keys(run.nativeValues ?? {}).length +
    (run.chatParameters === undefined ? 0 : CHAT_PARAMETER_KEYS.length);
  const refText =
    run.referenceImages.length > 0 ? ` · ${String(run.referenceImages.length)} 张参考图` : "";
  return `${durationText(run.durationMs)}${usageText === null ? "" : ` · ${usageText}`} · ${String(paramCount)} 项参数${refText}`;
}

/** 运行记录工具条：范围切换与「清空」入口。 */
export const RunHistoryToolbar = ({
  onClearClick,
  onScopeChange,
  runCount,
  scope,
}: {
  onClearClick: () => void;
  onScopeChange: ((scope: "all" | "current") => void) | undefined;
  runCount: number;
  scope: "all" | "current";
}) => (
  <div className="flex flex-wrap items-center gap-2">
    {onScopeChange !== undefined && (
      <div aria-label="运行记录范围" className="flex items-center gap-1" role="radiogroup">
        <SelectChip
          onClick={() => {
            onScopeChange("current");
          }}
          selected={scope === "current"}
          shape="pill"
        >
          当前模型
        </SelectChip>
        <SelectChip
          onClick={() => {
            onScopeChange("all");
          }}
          selected={scope === "all"}
          shape="pill"
        >
          全部模型
        </SelectChip>
      </div>
    )}
    <Button
      aria-label="清空运行记录"
      className="text-ink-muted ml-auto h-auto px-2 py-1"
      disabled={runCount === 0}
      onClick={onClearClick}
      size="sm"
      variant="ghost"
    >
      <Trash2 className="size-3.5" data-icon="inline-start" />
      清空
    </Button>
  </div>
);

/** 清空运行记录的二次确认条：明确删除范围与不可恢复。 */
export const RunHistoryClearConfirm = ({
  onCancel,
  onConfirm,
  runCount,
  scope,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  runCount: number;
  scope: "all" | "current";
}) => (
  <div
    className="border-destructive/30 bg-destructive/10 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
    role="alert"
  >
    <span className="text-xs leading-relaxed">
      将删除{scope === "all" ? "全部模型" : "当前模型"}的 {String(runCount)}{" "}
      条运行记录，且不可恢复。
    </span>
    <Button className="ml-auto" onClick={onConfirm} size="sm" type="button" variant="outline">
      确认清空
    </Button>
    <Button onClick={onCancel} size="sm" type="button" variant="ghost">
      取消
    </Button>
  </div>
);

/** 空范围占位：保留范围切换入口，当前模型为空时可一键查看全部模型。 */
export const RunHistoryEmpty = ({
  onScopeChange,
  scope,
}: {
  onScopeChange: ((scope: "all" | "current") => void) | undefined;
  scope: "all" | "current";
}) => (
  <div className="border-border bg-surface-1 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-3">
    <p className="text-ink-soft text-xs" role="status">
      {scope === "current" ? "当前模型还没有运行记录。" : "还没有任何运行记录。"}
    </p>
    {scope === "current" && onScopeChange !== undefined && (
      <Button
        className="ml-auto"
        onClick={() => {
          onScopeChange("all");
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        查看全部模型
      </Button>
    )}
  </div>
);
