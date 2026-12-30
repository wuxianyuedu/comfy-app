"use client";

// ── 测试模型 · 多模型并排对比（#5716）──────────────────────────────────
// 会话层本来已按「用途 + 模式 + 模型」隔离；这里把「同一组参数跑 2–4 个
// 候选」摆成一等任务：勾选候选 → 并行触发生成 → 每格独立状态 / 产物 /
// 耗时 / 错误，单格可取消。不重写生成引擎：onRun 只交回各格 sessionKey，
// 由页面复用现有 `generate(key, values, referenceImages)`。

import { useState } from "react";
import { Play, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { SelectChip } from "~/components/ui/select-chip";
import { cn } from "~/lib/utils";
import { clampText } from "~/lib/text-clamp";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";
import {
  estimateModelCost,
  formatCost,
  formatUsageSummary,
  readModelTestPrice,
} from "./model-test-usage";

import { modelTestSessionKey, type ModelTestKind } from "./model-test-config";
import type { ModelTestResult } from "./model-test-result";
import type { ModelTestRun } from "./model-test-runs";

export type CompareCandidate = { label: string; value: string };

/** 并排格只需要会话里的这三项读数。 */
export type CompareSession = {
  error: string | null;
  generating: boolean;
  result: ModelTestResult;
};

const MAX_COMPARE = 4;

function statusOf(session: CompareSession | undefined): string {
  if (session === undefined) {
    return "待生成";
  }
  if (session.generating) {
    return "生成中";
  }
  if (session.error !== null) {
    return "失败";
  }
  return session.result === null ? "待生成" : "成功";
}

function compareRunMetaText(run: ModelTestRun | undefined): string {
  if (run === undefined) {
    return EMPTY_PLACEHOLDER;
  }
  const usageText = formatUsageSummary(run.usage);
  const cost = estimateModelCost(run.usage, readModelTestPrice());
  return `${String(run.durationMs)} ms${usageText === null ? "" : ` · ${usageText}`}${
    cost === null ? "" : ` · ${formatCost(cost)}`
  }`;
}

const CompareResultCard = ({
  candidateLabel,
  latestRun,
  onCancel,
  session,
  sessionKey,
}: {
  candidateLabel: string;
  latestRun: ModelTestRun | undefined;
  onCancel: (sessionKey: string) => void;
  session: CompareSession | undefined;
  sessionKey: string;
}) => {
  const status = statusOf(session);
  return (
    <div className="border-border bg-surface-1 flex min-w-0 flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold">{candidateLabel}</span>
        <span className="text-ink-muted text-2xs ml-auto">
          {session?.generating === true ? "进行中" : compareRunMetaText(latestRun)}
        </span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-2xs font-semibold",
            status === "成功" && "bg-success/10 text-success-strong",
            status === "失败" && "bg-destructive/10 text-destructive",
            status === "生成中" && "bg-warning/10 text-warning-strong",
            status === "待生成" && "bg-subtle text-ink-muted",
          )}
        >
          {status}
        </span>
        {session?.generating === true && (
          <Button
            aria-label={`取消 ${candidateLabel}`}
            className="min-w-6"
            onClick={() => {
              onCancel(sessionKey);
            }}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <X className="size-4" data-icon="inline-start" />
          </Button>
        )}
      </div>
      {session?.error !== null && session !== undefined && (
        <p className="text-destructive text-2xs leading-relaxed">
          {clampText(session.error, { maxLength: 200 })}
        </p>
      )}
      {session?.result !== undefined && session.result !== null && (
        <div className="bg-canvas-deep flex min-h-24 items-center justify-center overflow-hidden rounded-md">
          {session.result.kind === "chat" ? (
            <p className="text-2xs max-h-40 overflow-y-auto p-2 leading-relaxed break-words whitespace-pre-wrap">
              {session.result.text}
            </p>
          ) : (
            <MediaThumbnail
              alt={candidateLabel}
              as={session.result.kind}
              className="max-h-40 w-full object-contain"
              src={session.result.url}
            />
          )}
        </div>
      )}
    </div>
  );
};

export const ModelTestComparePanel = ({
  candidates,
  kind,
  mode,
  onCancel,
  onRun,
  runs,
  sessions,
}: {
  /** 当前模式下可对比的候选（值 = sessionKey 的模型段）。 */
  candidates: Array<CompareCandidate>;
  kind: ModelTestKind;
  mode: string;
  onCancel: (sessionKey: string) => void;
  /** 并行触发一次生成：每个 sessionKey 一次真实调用。 */
  onRun: (sessionKeys: Array<string>) => void;
  runs: Array<ModelTestRun>;
  /** 各格的运行状态（按 sessionKey 索引）。 */
  sessions: Record<string, CompareSession>;
}) => {
  const [enabled, setEnabled] = useState(false);
  const contextKey = `${kind}::${mode}`;
  const [selectionState, setSelectionState] = useState<{
    context: string;
    values: Array<string>;
  }>({ context: contextKey, values: [] });
  const [startedState, setStartedState] = useState<{ context: string; value: boolean }>({
    context: contextKey,
    value: false,
  });
  const selected = selectionState.context === contextKey ? selectionState.values : [];
  const started = startedState.context === contextKey ? startedState.value : false;
  const activeSelected = selected.filter((value) =>
    candidates.some((candidate) => candidate.value === value),
  );

  const toggle = (value: string) => {
    setSelectionState((previous) => {
      const current = previous.context === contextKey ? previous.values : [];
      const next = current.includes(value)
        ? current.filter((item) => item !== value)
        : current.length >= MAX_COMPARE
          ? current
          : [...current, value];
      return { context: contextKey, values: next };
    });
    setStartedState({ context: contextKey, value: false });
  };
  const sessionKeys = activeSelected.map((value) => modelTestSessionKey(kind, mode, value));

  return (
    <section
      aria-label="多模型对比"
      className="border-border bg-surface flex flex-col gap-3 rounded-xl border p-4 shadow-sm"
    >
      {/* 多模型对比是次要入口（本轮：不再撑满整行去压过「生成」主按钮，收成内容宽度）。 */}
      <SelectChip
        className="self-start"
        onClick={() => {
          setEnabled((previous) => !previous);
        }}
        selected={enabled}
        shape="pill"
      >
        多模型对比（2–{String(MAX_COMPARE)} 个）
      </SelectChip>
      {enabled && (
        <>
          <p className="text-ink-soft text-2xs leading-relaxed">
            勾选同一模式下的候选，用当前输入并行测试。远端按上游计费、本地占用 ComfyUI
            队列；每格可单独取消。
          </p>
          <div className="flex flex-wrap gap-2">
            {candidates.map((candidate) => {
              const checked = activeSelected.includes(candidate.value);
              return (
                <SelectChip
                  className={cn(
                    "text-2xs",
                    !checked &&
                      activeSelected.length >= MAX_COMPARE &&
                      "cursor-not-allowed opacity-50",
                  )}
                  disabled={!checked && activeSelected.length >= MAX_COMPARE}
                  key={candidate.value}
                  onClick={() => {
                    toggle(candidate.value);
                  }}
                  selected={checked}
                  shape="pill"
                >
                  {candidate.label}
                </SelectChip>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={activeSelected.length < 2}
              onClick={() => {
                if (activeSelected.length < 2) {
                  return;
                }
                setStartedState({ context: contextKey, value: true });
                onRun(sessionKeys);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <Play className="size-4" data-icon="inline-start" />
              并行（会计费）{String(activeSelected.length)} 个模型
            </Button>
            {activeSelected.length < 2 && (
              <span className="text-ink-muted text-2xs">至少选 2 个</span>
            )}
          </div>
        </>
      )}
      {enabled && started && activeSelected.length >= 2 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {activeSelected.map((value) => {
            const sessionKey = modelTestSessionKey(kind, mode, value);
            return (
              <CompareResultCard
                candidateLabel={
                  candidates.find((candidate) => candidate.value === value)?.label ?? value
                }
                key={sessionKey}
                latestRun={runs.find((run) => run.sessionKey === sessionKey)}
                onCancel={onCancel}
                session={sessions[sessionKey]}
                sessionKey={sessionKey}
              />
            );
          })}
        </div>
      )}
    </section>
  );
};
