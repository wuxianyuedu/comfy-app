"use client";

/**
 * 代码成片工作台顶部读数（FR-CF-07）：整片预计耗时与队列进度。
 * 两者都只是排期读数，不是闸门，不影响能否渲染。
 */
import { trimFixed } from "~/lib/number-format";
import {
  estimateFilmRenderCost,
  estimateRenderQueue,
  type RenderBudgetContract,
  type RenderQueueRender,
} from "~/lib/codefilm/render-budget";
import type { CodeFilmRenderFrame } from "~/lib/codefilm/render-status";

function formatMinutes(seconds: number): string {
  return trimFixed(seconds / 60, 1) ?? "0";
}

function formatRemaining(seconds: number): string {
  if (seconds < 60) {
    return `${String(Math.round(seconds))} 秒`;
  }
  return `${formatMinutes(seconds)} 分钟`;
}

export type CodeFilmBudgetSummaryProps = {
  contract: RenderBudgetContract | null;
  frames: Readonly<Record<string, CodeFilmRenderFrame>>;
  renders: ReadonlyArray<RenderQueueRender>;
};

export const CodeFilmBudgetSummary = ({
  contract,
  frames,
  renders,
}: CodeFilmBudgetSummaryProps) => {
  if (contract === null || contract.shots.length === 0) {
    return null;
  }
  const film = estimateFilmRenderCost(contract);
  const queue = estimateRenderQueue(contract, renders, frames);
  return (
    <section
      aria-label="渲染成本与队列读数"
      className="border-border-subtle bg-subtle/40 text-ink-soft flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs"
      data-component="codefilm-budget-summary"
    >
      <span className="text-ink font-medium" data-testid="codefilm-film-estimate">
        本片预计 {formatMinutes(film.seconds)} 分钟（{String(film.seconds)} 秒 ·{" "}
        {String(film.shotCount)} 镜）
      </span>
      <span data-testid="codefilm-render-queue">
        队列：已完成 {String(queue.doneFrames)} 帧 · 进行中 {String(queue.runningFrames)} 帧 ·
        排队中 {String(queue.queuedFrames)} 帧 · 预计剩余 {formatRemaining(queue.remainingSeconds)}
      </span>
      <span className="text-ink-fainter text-2xs">估算读数，不是耗时承诺，也不阻断渲染</span>
    </section>
  );
};
