"use client";

/**
 * WorkflowRunLogModal —— 工作流库就地运行的全屏执行日志弹窗。与项目画布GlobalStepLogPanel 同款（级别筛选 + 自动滚动 + 加宽/收窄 + 取消）。日志与运行态由
 * workflow-run-store 托管：卸载再打开仍能看到生成中状态与全部日志（SSE 重连由服务端
 * 回放补齐）。数据经 useSyncExternalStore 读，时间线主体收在 `logs/TaskLogTimeline`。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FileText, X } from "lucide-react";
import {
  getWorkflowRunStoreSnapshot,
  subscribeWorkflowRunStore,
  runLogSourceLabel,
  type WorkflowRunMeta,
  type WorkflowRunSource,
} from "~/lib/workflow/workflow-run-store";
import { useCancelTask } from "../project-canvas/hooks/use-cancel-task";
import { WorkflowRunRawCliModal } from "./WorkflowRunRawCliModal";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { StatusBadge } from "~/components/ui/status-badge";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { SelectMenu } from "~/components/ui/select-menu";
import { Skeleton } from "~/components/ui/skeleton";
import { modalWidth } from "~/components/ui/dialog-width";
import { useWidePanel, WidePanelToggle } from "~/components/ui/wide-panel";
import { TaskLogEmptyHint, TaskLogTimeline } from "~/components/studio/logs/TaskLogTimeline";

export type WorkflowRunLogModalProps = {
  onClose: () => void;
  onViewTaskIdChange: (taskId: string | null) => void;
  open: boolean;
  /** 可选：只看某个来源的运行（画布节点 / 工坊封装各自独立入口时传入）。 */
  source?: WorkflowRunSource;
  /** 当前要查看的运行（受控：节点卡片点击时上抛）。 */
  viewTaskId: string | null;
  /** 所属工作流：日志只展示当前工作流的运行（切换工作流独立显示）。 */
  workflowId: string;
};

/* 弹窗宽度档：默认 5xl（行是「时刻 + 级别 + 正文」，与执行日志同密度）；
 * 加宽档统一贴视线两边。写`w-*` 而不是`max-w-*` 的理由见
 *`~/components/ui/dialog-width` 的文件头（ISSUE #720）。 */
const RUN_LOG_WIDTH = modalWidth("w-5xl");

export const WorkflowRunLogModal = ({
  workflowId,
  source,
  viewTaskId,
  onViewTaskIdChange,
  open,
  onClose,
}: WorkflowRunLogModalProps) => {
  const snapshot = useSyncExternalStoreShim();
  /* 「查看完整输出」弹窗：拉取 comfy-cli 未经截断的完整原文（JSON 折叠高亮）。 */
  const [rawOpen, setRawOpen] = useState(false);
  /* 只取当前工作流自己的运行（新→旧），避免把别的工作流的日志串进来。
   * 传入 source 时进一步按来源过滤（画布节点 / 工坊封装各自只看自己的）。 */
  const runs = useMemo(
    () =>
      snapshot.runs.filter((r) => r.workflowId === workflowId && (!source || r.source === source)),
    [snapshot.runs, workflowId, source],
  );

  /* 面板**打开那一刻**裁决默认选中：优先「运行中」的会话（本次运行日志），
   * 没有运行中的落到最近一次。打开之后不再自动切换 —— 用户手动翻旧记录不能
   * 被弹回。此前的判据是「选中仍属于本工作流就不动」：viewTaskId 粘滞指向
   * 上次看过的已完成运行时，哪怕有运行中的会话也永远不会切过去。 */
  const openedRef = useRef(false);
  useEffect(() => {
    if (!open) {
      openedRef.current = false;
      return;
    }
    if (openedRef.current) {
      return;
    }
    openedRef.current = true;
    const active = runs.find((r) => r.status === "running" || !r.status);
    const target = active ?? runs[0];
    if (target && target.taskId !== viewTaskId) {
      onViewTaskIdChange(target.taskId);
    }
  }, [open, runs, viewTaskId, onViewTaskIdChange]);

  const run: WorkflowRunMeta | null = useMemo(
    () => (viewTaskId === null ? null : (runs.find((r) => r.taskId === viewTaskId) ?? null)),
    [viewTaskId, runs],
  );
  const logs = run?.logs ?? [];

  /* 加宽档与它的记忆收在`~/components/ui/wide-panel`（规范 16 §16.2.4.18）。 */
  const panel = useWidePanel("wflib-run-log", RUN_LOG_WIDTH);
  /* 取消失败的可见出口（ISSUE #4469）：此前 onFailed 传空函数，网络断 / 404 时
   * 按钮悄悄恢复、任务继续跑，用户完全不知道取消没送达。与画布日志面板
   * （`onFailed: setError`）同款，落到弹窗顶部横幅。 */
  const [cancelError, setCancelError] = useState<string | null>(null);
  const { cancelling, cancel } = useCancelTask({
    taskId: viewTaskId,
    onFailed: setCancelError,
  });

  if (!open) {
    return null;
  }

  /* 未知 ≠ 运行中（ISSUE #4469）：run === null 表示这条运行已被登记表（上限 32 条）
   * 挤掉、查不到了 —— 不能再兜底成 running，否则头部挂「运行中」、取消按钮指向已
   * 消失的任务、raw-cli 弹窗以 1.5s 永久轮询一个查不到的 id。按 done 中性兜底，
   * 文案直说「记录已清理」。run 在但 status 未到（刚登记）仍是正常运行中。 */
  const runMissing = viewTaskId !== null && run === null;
  const status = runMissing ? "done" : (run?.status ?? "running");
  /* 文案在这里，配色走`ui/status-badge` 的同一份状态 → 语义 token 映射
   *（规范 16 §16.2.4.5）。 */
  const statusLabel = runMissing
    ? "记录已清理"
    : status === "done"
      ? "完成"
      : status === "failed"
        ? "失败"
        : `运行中`;

  const onCancel = () => {
    setCancelError(null); // 重试前清掉上一次失败提示
    void cancel();
  };

  /* 关闭语义（Esc / 点遮罩 / 焦点锁与归还）交给`ui/dialog`：此前自绘遮罩 +
 手写「点到自己才算关闭」的判定，Esc 没接、焦点不锁也不归还。 */
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-label="执行日志"
        className="bg-transparent p-0 ring-0"
        data-testid="wflib-log-modal"
        popupClassName={panel.widthClass}
        showCloseButton={false}
      >
        {/* 宽度只由弹窗外壳给一次（`popupClassName`）：内层面板若再带宽度类，会比被基类
            `max-w-[calc(100%-2rem)]` 封顶的外壳宽出 16px、向右溢出，加宽后左右留白
            不对称（ISSUE #4709，与 LogPanel 同形同修）。 */}
        <div className="border-border bg-panel flex h-[85vh] flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/12 dark:shadow-black/60">
          {/* Header */}
          <div className="border-border bg-card flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
            <div className="flex min-w-0 items-center gap-2">
              <FileText className="text-primary-strong shrink-0" size={16} />
              <span className="text-ink truncate text-sm font-semibold">执行日志</span>
              {run && (
                <Hint label={run.workflowName}>
                  <span className="text-ink-muted text-2xs max-w-55 truncate">
                    {run.workflowName}
                  </span>
                </Hint>
              )}
              {run && (
                <Badge size="pill-sm" tone="neutral">
                  {runLogSourceLabel(run.source)}
                </Badge>
              )}
              {(run ?? runMissing) && (
                <StatusBadge
                  className="text-3xs px-1.5 py-px"
                  dot={false}
                  label={statusLabel}
                  status={runMissing ? "idle" : status}
                />
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {/* 运行中唯一的处置动作 = 取消：提到动作组第一位、给足触控尺寸（size sm
                  ≥28px，不再被覆写成约 19px），并用 danger-solid 把它从一排淡色辅助控件
                  里拎出来——任务卡住时用户要找的就是它（#5981 P1 / §3.16.2 第 2、10 条）。 */}
              {viewTaskId !== null && status === "running" && (
                <Hint label="取消当前查看的任务" wrap>
                  <Button
                    data-testid="wflib-log-cancel"
                    disabled={cancelling}
                    onClick={onCancel}
                    size="sm"
                    variant="danger-solid"
                  >
                    {cancelling ? "× 取消中…" : "× 取消"}
                  </Button>
                </Hint>
              )}
              {runs.length > 1 && (
                <SelectMenu
                  aria-label="切换查看的任务"
                  className="text-2xs max-w-50"
                  labels={Object.fromEntries(
                    runs.map((r) => [
                      r.taskId,
                      `${r.workflowName} · ${
                        r.status === "done" ? "完成" : r.status === "failed" ? "失败" : "运行中"
                      }`,
                    ]),
                  )}
                  onChange={(v) => {
                    onViewTaskIdChange(v || null);
                  }}
                  options={runs.map((r) => r.taskId)}
                  value={viewTaskId ?? ""}
                />
              )}
              {/* 辅助控件保持 ghost，但「查看完整输出」也回到正常触控尺寸（size xs ≥24px），
                  不再与主操作一样被压成淡红小字。 */}
              <Hint label="查看 comfy-cli 完整输出（未经截断、可格式化 JSON）" wrap>
                <Button
                  className="text-ink-muted hover:text-ink-strong"
                  data-testid="wflib-log-raw"
                  disabled={viewTaskId === null}
                  onClick={() => {
                    setRawOpen(true);
                  }}
                  size="xs"
                  variant="ghost"
                >
                  查看完整输出
                </Button>
              </Hint>
              <WidePanelToggle
                className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                panel={panel}
              />
              <Hint accessibleName label="关闭">
                <Button
                  className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                  onClick={onClose}
                  size="icon-sm"
                  variant="ghost"
                >
                  <X data-icon="inline-start" size={16} />
                </Button>
              </Hint>
            </div>
          </div>

          {/* 时间线主体（级别筛选 + 自动滚动 + 虚拟列表 + 底栏计数）—— 共享组件 */}
          <TaskLogTimeline
            emptySlot={
              runMissing ? (
                <TaskLogEmptyHint
                  description="可关闭本窗重新发起运行，或从「切换查看的任务」选另一条。"
                  message="该运行的记录已清理，日志不可再取"
                />
              ) : run !== null && status === "running" && logs.length === 0 ? (
                /* 运行中且还没日志：用与真实行同形的骨架，而不是拿空态冒充加载态
                 * （§3.16.2 第 8 条）。 */
                <div className="flex flex-col gap-2 p-4" data-testid="wflib-log-loading">
                  {[0, 1, 2, 3].map((row) => (
                    <div className="flex items-center gap-2.5" key={row}>
                      <Skeleton className="bg-muted h-4 w-16 shrink-0" />
                      <Skeleton className="bg-muted h-4 w-10 shrink-0" />
                      <Skeleton className="bg-muted h-4 flex-1" />
                    </div>
                  ))}
                </div>
              ) : (
                <TaskLogEmptyHint
                  message={run === null ? "运行生成后此处会显示执行步骤日志" : "等待日志…"}
                />
              )
            }
            listClassName="bg-panel-deep/60"
            logs={logs}
            rowTestId="wflib-modal-log-line"
            topSlot={
              <>
                {/* 取消失败的即时反馈（ISSUE #4469）：网络断 / 404 时 useCancelTask 的
                 * onFailed 落到这里，不再静默 —— 与运行错误横幅同款样式。失败就地补一行
                 * 「怎么重试」（重试入口就是标题栏那枚「取消」，不新增控件，#5981 P2）。 */}
                {cancelError !== null && cancelError !== "" ? (
                  <div
                    className="border-destructive/30 bg-destructive/6 text-destructive mb-2 flex-col gap-1 rounded border p-2 text-sm"
                    data-testid="wflib-log-cancel-error"
                  >
                    <div className="wrap-break-word whitespace-pre-wrap">{cancelError}</div>
                    <div className="text-ink-muted text-2xs mt-1">
                      取消未送达，任务可能仍在运行；可点标题栏的「取消」重试，若仍失败请检查网络，或到「队列」页终止该任务。
                    </div>
                  </div>
                ) : null}
                {run?.errorMessage !== undefined && run.errorMessage !== "" ? (
                  <div className="border-destructive/30 bg-destructive/6 text-destructive mb-2 flex-col gap-1 rounded border p-2 text-sm">
                    <div className="wrap-break-word whitespace-pre-wrap">{run.errorMessage}</div>
                  </div>
                ) : null}
              </>
            }
          />
        </div>
      </DialogContent>
      <WorkflowRunRawCliModal
        onClose={() => {
          setRawOpen(false);
        }}
        open={rawOpen}
        running={status === "running"}
        taskId={viewTaskId}
      />
    </Dialog>
  );
};

/* useSyncExternalStore 的局部包装：让本文件保持单一 import 来源。 */
function useSyncExternalStoreShim() {
  return useSyncExternalStore(
    subscribeWorkflowRunStore,
    getWorkflowRunStoreSnapshot,
    getWorkflowRunStoreSnapshot,
  );
}
