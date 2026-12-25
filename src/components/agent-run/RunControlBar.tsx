"use client";

// AI 自主执行 run 的控制条（Phase 6 · P6-3）——画布 / 工坊两处共用的「暂停与审批」操作台。
//
// 只做展示 + 把点击上抛给`useAgentRun`（IO/轮询都在 hook）。按 run.status 呈现不同操作：
// 未启动=填目标+选审批粒度+启动；执行中=下一步提示+暂停/取消；等待确认=点头继续/暂停/取消；
// 已暂停=继续/取消；完成/失败/取消=状态+重新开始。复用 Button/Badge/Textarea（不自造原语）。
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { RunApprovalActions, RunSpendStrip } from "./RunControlBarParts";
import { RunLogList, RunStartPanel, RunStatusLine } from "./RunControlBarSections";
import { useAgentRun, type AgentRunController } from "./use-agent-run";
import type { RunStatus } from "~/lib/production/run-types";

const STATUS_LABEL: Record<RunStatus, string> = {
  idle: "未启动",
  running: "执行中",
  awaiting_approval: "等待确认",
  paused: "已暂停",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const STATUS_BADGE: Record<RunStatus, "default" | "secondary" | "destructive" | "outline"> = {
  idle: "outline",
  running: "default",
  awaiting_approval: "secondary",
  paused: "secondary",
  done: "default",
  failed: "destructive",
  cancelled: "outline",
};

const STARTABLE_STATUSES: ReadonlySet<RunStatus> = new Set(["idle", "done", "failed", "cancelled"]);

/**
 * 纯展示部分（单独导出便于按状态直接单测，不必跑真实 hook）。
 *
 * `embedded` 给「外层已经有卡片容器与标题」的宿主用（项目主页）：去掉自身
 * `border-b` / 背景 / 内距与「AI 自主成片」标题，只留状态与操作，避免第三层容器
 * 与双标题。工坊仍走默认档（它是顶在阶段轨上方的横条）。
 */
export const RunControlBarView = ({
  c,
  embedded = false,
}: {
  c: AgentRunController;
  embedded?: boolean;
}) => {
  if (!c.projectId) {
    return null;
  }
  const { run } = c;
  const busy = c.busy;
  /* 嵌在主頁卡片里时，这一屏的唯一实心主按钮归「继续 → 当前阶段」；AI 自主成片
   * 是可选加速器，用自己的软底档，不再与主行动争夺注意力（#5947 / 03 §3.16.3）。 */
  const actionVariant = embedded ? "primary" : "default";

  return (
    <div
      className={cn(
        "z-base flex flex-col gap-2",
        !embedded && "border-border-subtle bg-panel border-b px-4 py-2.5",
      )}
    >
      <div className="flex items-center gap-2">
        {!embedded && <span className="text-ink-field text-sm font-semibold">AI 自主成片</span>}
        <Badge variant={STATUS_BADGE[run.status]}>{STATUS_LABEL[run.status]}</Badge>
        <RunStatusLine c={c} />
      </div>

      <RunSpendStrip run={run} />
      <RunLogList log={run.log} />

      {STARTABLE_STATUSES.has(run.status) && <RunStartPanel actionVariant={actionVariant} c={c} />}

      {run.status === "running" && (
        <div className="flex flex-wrap items-center gap-2">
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
            取消
          </Button>
        </div>
      )}

      {run.status === "awaiting_approval" && (
        <RunApprovalActions actionVariant={actionVariant} c={c} />
      )}

      {run.status === "paused" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={busy}
            onClick={() => {
              void c.resume();
            }}
            size="sm"
            type="button"
            variant={actionVariant}
          >
            继续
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
            取消
          </Button>
        </div>
      )}

      {run.status === "failed" && run.error !== null && run.error !== "" ? (
        <p className="text-destructive text-xs">{run.error}</p>
      ) : null}
      {c.error ? <p className="text-destructive text-xs">{c.error}</p> : null}
    </div>
  );
};

export const RunControlBar = ({ embedded = false }: { embedded?: boolean }) => {
  return <RunControlBarView c={useAgentRun()} embedded={embedded} />;
};
