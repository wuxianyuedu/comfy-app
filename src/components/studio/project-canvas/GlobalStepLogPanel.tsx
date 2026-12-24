"use client";

/**
 * GlobalStepLogPanel —— 全局执行步骤日志面板
 * 用居中弹窗而非底部抽屉：抽屉会压缩画布空间，且与 MiniMap、底部状态栏易重叠。
 * 「调试模式」开关仅控制入口按钮显隐；弹窗打开后不受该开关影响，避免操作中突然消失。
 */

import { Checkbox } from "~/components/ui/checkbox";

import React from "react";
import { FileText, X } from "lucide-react";
import { StepLogRow } from "./StepLogRow";
import { StepLogTaskPicker } from "./StepLogTaskPicker";
import type { StepLogEntry } from "./step-log-cache";
import { EmptyState } from "~/components/ui/empty-state";
import { SelectChip } from "~/components/ui/select-chip";
import { Hint } from "~/components/ui/hint";
import { ValidationErrorList } from "~/components/ui/validation-error-list";
import { FieldLabel } from "~/components/ui/field";
import { Button } from "~/components/ui/button";
import { useGlobalStepLogPanelState } from "./hooks/use-global-step-log-panel-state";
import { StatusBadge } from "~/components/ui/status-badge";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { WidePanelToggle } from "~/components/ui/wide-panel";
import { VirtualLogList } from "~/components/studio/logs/VirtualLogList";
import { LogSearchInput } from "~/components/studio/logs/LogSearchInput";

/* 稳定引用：VirtualLogList 用它做 layoutRows 的 useMemo 依赖，内联箭头每次父渲染
 * 新建会让日志位置表每帧重算（#5035 卡顿）。 */
const stepLogMessage = (log: StepLogEntry): string => log.msg;

type Level = StepLogEntry["level"];

const FILTER_LABELS: Array<{ label: string; value: Level | "all" }> = [
  { label: "全部", value: "all" },
  { label: "错误", value: "error" },
  { label: "警告", value: "warn" },
  { label: "完成", value: "success" },
  { label: "进度", value: "progress" },
  { label: "信息", value: "info" },
];

const isTaskCancellable = (taskId: string | null, status: string | null | undefined): boolean => {
  if (taskId === null || taskId === "") {
    return false;
  }
  return (
    status !== "SUCCEEDED" && status !== "FAILED" && status !== "TIMEOUT" && status !== "CANCELLED"
  );
};

const LogPanelHeader = ({
  cachedIds,
  cancellingFromPanel,
  connected,
  onCancelFromPanel,
  onClear,
  panel,
  setOpen,
  setViewTaskId,
  status,
  statusLabel,
  taskId,
}: {
  cachedIds: Array<string>;
  cancellingFromPanel: boolean;
  connected: boolean;
  onCancelFromPanel: () => void;
  onClear: () => void;
  panel: ReturnType<typeof useGlobalStepLogPanelState>["panel"];
  setOpen: (open: boolean) => void;
  setViewTaskId: (taskId: string | null) => void;
  status: ReturnType<typeof useGlobalStepLogPanelState>["status"];
  statusLabel: string;
  taskId: string | null;
}) => (
  <div className="border-border-strong bg-surface-1 flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
    <div className="flex min-w-0 items-center gap-2">
      <FileText className="text-primary-strong shrink-0" size={16} />
      <span className="text-ink-bright truncate text-sm font-semibold">执行日志</span>
      <StatusBadge
        className="text-3xs px-1.5 py-px"
        dot={false}
        label={statusLabel}
        status={status ?? "IDLE"}
      />
      <Hint label={connected ? "SSE 已连接" : "SSE 未连接"}>
        <span
          className={`inline-block size-1.5 shrink-0 rounded-full ${
            connected
              ? "bg-success shadow-[0_0_6px_color-mix(in_srgb,var(--color-glow-success)_70%,transparent)]"
              : "bg-gray-600"
          }`}
        />
      </Hint>
    </div>

    <div className="flex shrink-0 items-center gap-2">
      {isTaskCancellable(taskId, status) ? (
        <Hint label="取消当前查看的任务" wrap>
          <Button
            className="border-destructive/30 bg-destructive/8 text-destructive/90 hover:bg-destructive/15 text-2xs rounded-md border px-2"
            data-testid="log-panel-cancel"
            disabled={cancellingFromPanel}
            onClick={onCancelFromPanel}
            size="xs"
            variant="outline"
          >
            {cancellingFromPanel ? "× 取消中…" : "× 取消"}
          </Button>
        </Hint>
      ) : null}
      {cachedIds.length > 0 && (
        <StepLogTaskPicker cachedIds={cachedIds} onSelect={setViewTaskId} taskId={taskId} />
      )}
      <Button
        className="border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright text-2xs rounded-md border px-2"
        onClick={onClear}
        size="xs"
        variant="outline"
      >
        清空
      </Button>
      <WidePanelToggle
        className="text-ink-muted hover:bg-subtle hover:text-ink-soft h-auto rounded-md p-1.5"
        panel={panel}
      />
      <Hint accessibleName label="关闭">
        <Button
          className="text-ink-muted hover:bg-subtle hover:text-ink-soft h-auto rounded-md p-1.5"
          onClick={() => {
            setOpen(false);
          }}
          variant="ghost"
        >
          <X data-icon="inline-start" size={16} />
        </Button>
      </Hint>
    </div>
  </div>
);

const LogFilterBar = ({
  autoscroll,
  filter,
  matchedAll,
  query,
  setAutoscroll,
  setFilter,
  setQuery,
}: {
  autoscroll: boolean;
  filter: Level | "all";
  matchedAll: Array<StepLogEntry>;
  query: string;
  setAutoscroll: (value: boolean) => void;
  setFilter: (value: Level | "all") => void;
  setQuery: (value: string) => void;
}) => (
  <div className="border-border-strong bg-surface-1 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5">
    <div aria-label="日志级别筛选" className="flex flex-wrap items-center gap-1" role="radiogroup">
      {FILTER_LABELS.map((option) => {
        const count =
          option.value === "all"
            ? matchedAll.length
            : matchedAll.filter((l) => l.level === option.value).length;
        return (
          <SelectChip
            className="px-2.5 py-1 text-sm"
            data-testid={`log-filter-${option.value}`}
            key={option.value}
            onClick={() => {
              setFilter(option.value);
            }}
            selected={filter === option.value}
            shape="compact"
          >
            {option.label}
            <span className="text-ink-fainter text-2xs ml-1">{count}</span>
          </SelectChip>
        );
      })}
    </div>
    <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
      <LogSearchInput onChange={setQuery} value={query} />
      <FieldLabel className="text-ink-soft flex cursor-pointer items-center gap-1.5 text-xs select-none">
        <Checkbox
          checked={autoscroll}
          className="accent-primary size-3.5 cursor-pointer"
          onCheckedChange={(checked) => {
            setAutoscroll(checked === true);
          }}
        />
        自动滚动
      </FieldLabel>
    </div>
  </div>
);

const LogEmptyState = ({
  noMatches,
  setFilter,
  setQuery,
  taskId,
}: {
  noMatches: boolean;
  setFilter: (value: Level | "all") => void;
  setQuery: (value: string) => void;
  taskId: string | null;
}) =>
  noMatches ? (
    <EmptyState
      action={
        <Button
          onClick={() => {
            setQuery("");
            setFilter("all");
          }}
          size="xs"
          variant="outline"
        >
          清空搜索与筛选
        </Button>
      }
      description="换个关键词，或切回「全部」级别再试。"
      icon={FileText}
      title="没有匹配的日志"
      variant="panel"
    />
  ) : (
    <EmptyState
      description={
        taskId === null
          ? "运行一次生成后，执行步骤会按阶段显示在这里。"
          : "这个任务还没有步骤日志；生成开始后会实时追加。"
      }
      icon={FileText}
      title={taskId === null ? "运行生成后此处会显示执行步骤日志" : "等待日志…"}
      variant="panel"
    />
  );

const LogPanelTopSlot = ({
  error,
  valErrs,
}: {
  error: string | null;
  valErrs: NonNullable<React.ComponentProps<typeof ValidationErrorList>["errors"]>;
}) => (
  <>
    {valErrs.length > 0 && (
      <div className="border-destructive/40 bg-destructive/8 mb-2 rounded border p-2">
        <div className="text-destructive mb-1.5 text-sm font-semibold">
          ⚠ 工作流验证错误（{valErrs.length}）
        </div>
        <ValidationErrorList className="text-destructive/95" errors={valErrs.slice(0, 12)} />
        {valErrs.length > 12 && (
          <div className="text-destructive/80 mt-1 text-xs">+{valErrs.length - 12} more…</div>
        )}
      </div>
    )}

    {!valErrs.length && error !== null && error !== "" && (
      <div className="border-destructive/30 bg-destructive/6 text-destructive/90 mb-2 flex flex-col gap-1 rounded border p-2 text-sm">
        <div className="wrap-break-word whitespace-pre-wrap">{error}</div>
      </div>
    )}
  </>
);

export const GlobalStepLogPanel = React.memo(() => {
  const {
    autoscroll,
    cachedIds,
    cancellingFromPanel,
    connected,
    error,
    errorCount,
    filter,
    hidden,
    logs,
    matchedAll,
    noMatches,
    onCancelFromPanel,
    onClear,
    open,
    panel,
    query,
    setAutoscroll,
    setFilter,
    setOpen,
    setQuery,
    setViewTaskId,
    status,
    statusLabel,
    taskId,
    valErrs,
    visible,
    visibleAll,
  } = useGlobalStepLogPanelState();
  if (hidden) {
    return null;
  }

  return (
    <>
      {/* 浮动触发按钮 —— 仅调试模式开启时渲染。 */}
      <Hint label="打开执行日志">
        <Button
          className="bg-panel border-border-strong text-ink-soft hover:border-ink-fainter hover:text-ink-bright z-canvas-max text-2xs pointer-events-auto fixed top-16 right-3 h-auto items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium shadow-lg"
          data-testid="step-log-trigger"
          onClick={() => {
            setOpen(true);
          }}
          variant="outline"
        >
          <FileText data-icon="inline-start" size={12} />
          执行日志
          {errorCount > 0 && (
            <span className="bg-destructive/20 text-destructive text-3xs rounded-full px-1">
              {errorCount}
            </span>
          )}
        </Button>
      </Hint>

      {/* 关闭语义（Esc / 点遮罩 / 焦点锁与归还）交给`ui/dialog`：此前自绘遮罩 +
 手写「点到自己才算关闭」的判定，Esc 没接、焦点不锁也不归还。 */}
      <Dialog
        onOpenChange={(next) => {
          setOpen(next);
        }}
        open={open}
      >
        <DialogContent
          aria-label="执行步骤日志"
          className="bg-transparent p-0 ring-0"
          popupClassName={panel.widthClass}
          showCloseButton={false}
        >
          <div
            className={`border-border-strong bg-panel flex h-[85vh] flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/25 dark:shadow-black/60 ${panel.widthClass}`}
          >
            <LogPanelHeader
              cachedIds={cachedIds}
              cancellingFromPanel={cancellingFromPanel}
              connected={connected}
              onCancelFromPanel={onCancelFromPanel}
              onClear={onClear}
              panel={panel}
              setOpen={setOpen}
              setViewTaskId={setViewTaskId}
              status={status}
              statusLabel={statusLabel}
              taskId={taskId}
            />

            {/* 级别筛选栏 —— 一排里选一个，走 `ui/select-chip`
                （规范 16 §16.2.4.75）。此前是手搓的 `variant="ghost"` + 选中
                三元，选中档没钉悬停值：`ghost` 自带的
                `hover:bg-muted hover:text-foreground` 会把「已选中」在悬停期间
                改写成「未选中」的样子（与全局日志面板的级别筛选同源）。 */}
            <LogFilterBar
              autoscroll={autoscroll}
              filter={filter}
              matchedAll={matchedAll}
              query={query}
              setAutoscroll={setAutoscroll}
              setFilter={setFilter}
              setQuery={setQuery}
            />

            {/* Log body — 虚拟滚动（复用 VirtualLogList，与应用日志同款行样式） */}
            <VirtualLogList
              className="bg-canvas-deep/60"
              emptySlot={
                <LogEmptyState
                  noMatches={noMatches}
                  setFilter={setFilter}
                  setQuery={setQuery}
                  taskId={taskId}
                />
              }
              entries={visible}
              following={autoscroll}
              getMessage={stepLogMessage}
              onFollowingChange={setAutoscroll}
              renderRow={(log) => <StepLogRow log={log} query={query} />}
              topSlot={<LogPanelTopSlot error={error} valErrs={valErrs} />}
              watch={`${logs.length}:${filter}:${query}`}
            />

            {/* Footer */}
            <div className="border-border-strong bg-surface-1 text-ink-muted flex h-9 shrink-0 items-center justify-between border-t px-4 text-xs">
              <span>
                显示 {visible.length} / 总计 {visibleAll.length} 条
              </span>
              <span>保留最近 300 条</span>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
});
GlobalStepLogPanel.displayName = "GlobalStepLogPanel";
