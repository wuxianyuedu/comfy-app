"use client";

// 操纵台的两块独立展示件：花费条与审批动作（从 RunControlBarView 拆出，守住函数长度棘轮）。
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { ProgressBar } from "~/components/ui/progress-bar";
import { textHandler } from "~/lib/form-props";
import type { ProductionRun } from "~/lib/production/run-types";
import type { AgentRunController } from "./use-agent-run";

/** 花费条读数：已用 / 上限与百分比；缺单价落「没量到」而不是冒充 0。 */
function spendReading(run: ProductionRun): { pct: number | null; text: string } {
  const unit = run.spend.unit === "money" ? "元" : "GPU 秒";
  const used = run.spend.actualCost === null ? "没量到" : `${run.spend.actualCost} ${unit}`;
  const cap = run.spend.cap === null ? "未设上限" : `${run.spend.cap} ${unit}`;
  const pct =
    run.spend.actualCost !== null && run.spend.cap !== null && run.spend.cap > 0
      ? Math.min(100, (run.spend.actualCost / run.spend.cap) * 100)
      : null;
  return { pct, text: `已用 ${used} / 上限 ${cap}` };
}

export const RunSpendStrip = ({ run }: { run: ProductionRun }) => {
  const spend = spendReading(run);
  const visible =
    run.spend.cap !== null ||
    (run.spend.actualCost !== null && run.spend.actualCost > 0) ||
    run.spend.gpuSeconds > 0;
  if (!visible) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-ink-fainter text-2xs tabular-nums">花费：{spend.text}</span>
      {spend.pct !== null && (
        <ProgressBar
          ariaLabel="花费上限使用进度"
          className="max-w-40"
          showValue={false}
          value={spend.pct}
        />
      )}
      {run.spend.unit === "money" && run.spend.unmeasured.length > 0 && (
        <span className="text-warning-strong text-2xs">
          没量到：{run.spend.unmeasured.join(" / ")}
        </span>
      )}
    </div>
  );
};

export const RunApprovalActions = ({
  actionVariant,
  c,
}: {
  actionVariant: "default" | "primary";
  c: AgentRunController;
}) => {
  const [appendBudget, setAppendBudget] = useState("");
  const { run, busy } = c;
  const appendValue = Number(appendBudget);
  const canAppend = Number.isFinite(appendValue) && appendValue > 0;
  const isBudgetGate =
    run.awaitingReason.includes("花费上限") || run.awaitingReason.includes("预算");
  return (
    <div className="flex flex-col gap-2">
      {run.awaitingReason !== "" && (
        <p className="text-warning-strong text-xs" role="status">
          {run.awaitingReason}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {isBudgetGate ? (
          <>
            <Input
              aria-label="追加预算"
              className="h-9 w-28"
              inputMode="decimal"
              onChange={textHandler(setAppendBudget)}
              placeholder="追加额度"
              value={appendBudget}
            />
            <Button
              disabled={busy || !canAppend}
              onClick={() => {
                void c.approve(appendValue);
              }}
              size="sm"
              type="button"
              variant={actionVariant}
            >
              追加预算继续
            </Button>
          </>
        ) : (
          <Button
            disabled={busy}
            onClick={() => {
              void c.approve();
            }}
            size="sm"
            type="button"
            variant={actionVariant}
          >
            确认，继续
          </Button>
        )}
        <Button
          disabled={busy}
          onClick={() => {
            void c.pause();
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          暂停
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            void c.cancel();
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          {isBudgetGate ? "停止" : "取消"}
        </Button>
      </div>
    </div>
  );
};
