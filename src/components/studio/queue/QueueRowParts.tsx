"use client";

// 队列与运行 · **行与参数表**（#6471 从 `QueueMonitorParts` 拆出）：一条度量、
// 展开后的输入参数表，以及队列那一行本身（`QueueRowLine`，memo + 稳定回调）。

import { memo, useState } from "react";
import { ArrowUp, ChevronDown, Copy, FileText, FolderOpen, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import { StatusBadge } from "~/components/ui/status-badge";
import { TruncatedText } from "~/components/ui/truncated-text";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { TimeAgo } from "~/components/ui/time-ago";
import { displayValue } from "~/lib/display-value";
import { formatDurationMs } from "~/lib/progress";
import { isTerminalTaskStatus, taskStatusLabel } from "~/lib/task-state";

import { QueueMoveToPositionDialog } from "./QueueMoveToPositionDialog";
import type { QueueRow } from "./queue-monitor-config";
import { promptSummary, queueTaskDurationMs, shortTaskId } from "./queue-monitor-config";
import type { QueueTaskParamRow } from "./queue-task-params";

/** 一条度量：瓦片里的「上标签下数值」（重设计稿）。数值是「算出来的字符串」，
 * 空值不假装是 0；瓦片底用页面底色档，在白卡上读出一格一格。 */
export const Field = ({ label, children }: { children: string; label: string }) => {
  return (
    <div className="bg-canvas min-w-0 rounded-xl px-3.5 py-3">
      <dt className="text-ink-fainter text-2xs truncate">{label}</dt>
      <dd className="text-ink-strong mt-0.5 min-w-0 tabular-nums">
        {/* 值变了闪一下（`value-tick`，规范 06 §6.7 第 ③ 档）：这一屏每 1s 被
            轮询刷一次，「已跑 12 秒」与「已跑 13 秒」在屏幕上长得一模一样 ——
            不动一下的话，用户分不出「它还在动」与「它卡住了」。
            `key` 换成当前值即触发重挂载：**值没变就不重播**，于是它天然是
            「变化提示」而不是第二条循环动画。 */}
        <TruncatedText
          className="value-tick inline-block min-w-0 truncate text-sm font-semibold"
          key={children}
        >
          {displayValue(children)}
        </TruncatedText>
      </dd>
    </div>
  );
};

/** 展开后的输入参数表（ISSUE #5019）：两列网格，行来自
 * `queue-task-params` 的纯派生（长值已截断）。 */
export const QueueParamTable = ({
  detailLoading,
  paramRows,
}: {
  detailLoading: boolean;
  paramRows: Array<QueueTaskParamRow>;
}) => {
  if (detailLoading) {
    return <p className="text-ink-fainter px-0.5 text-xs">正在读取任务详情…</p>;
  }
  if (paramRows.length === 0) {
    return <p className="text-ink-fainter px-0.5 text-xs">没有读到可展示的输入参数。</p>;
  }
  /* 键值行走 `ui/key-value-rows` 基元（P17：视图不自写键值行）。用 `table`
   * 档：键列有语义表头且短标签不换行，值列自然折行不截断（#5074）。 */
  return (
    <KeyValueRows
      className="border-border-subtle bg-canvas-deep"
      items={paramRows.map((row) => ({ id: row.label, key: row.label, value: row.value }))}
      keyWrap
      layout="table"
      mono={false}
    />
  );
};

/** 参数表未展开时的稳定空数组：父级不再为每行现造 `[]`（规范 04 §4.8）。 */
const EMPTY_PARAM_ROWS: Array<QueueTaskParamRow> = [];

/**
 * 一行任务。排队行给 `leading`（位次），最近结果行不给（由状态徽标说话）。
 * 状态走 StatusBadge 语义色档、视图不出现颜色档（换主题不用改这里，规范 03 §3.6.2）；
 * 动作走 Button 基元，busy 时禁用（判据在 controller，本行不自己比 id）。
 * 模型徽标（ISSUE #5019）：`modelName` 来自工作流上挂的模型标签 —— 一眼看出
 * 这条队列任务是哪个模型的。`onToggleParams` 在场时给「参数」展开按钮，
 * 展开后参数表就地铺开（数据 = task.detail 的纯派生）。
 *
 * memo + 稳定回调：父级的轮询每秒都换一批 props 身份，行级闭包若由父级现造，
 * memo 形同虚设。回调统一收成 `(row|id) => void`，
 * 每行的 `onClick` 闭包在本组件自己的 render 里生成。
 */
const QueueRowLineBase = ({
  row,
  leading,
  etaText,
  isBusy,
  onCancel,
  onCopy,
  onMoveUp,
  onMoveToPosition,
  onRetry,
  onSelect,
  onOpenFolder,
  onOpenLog,
  onToggleParams,
  paramRows,
  paramsExpanded,
  paramsLoading,
  selected = false,
}: {
  etaText?: string;
  isBusy: (id: string) => boolean;
  leading?: string;
  onCancel: (row: QueueRow) => void;
  onCopy: (row: QueueRow) => void;
  onMoveToPosition?: (row: QueueRow, position: number) => void;
  onMoveUp: (row: QueueRow) => void;
  onOpenFolder: (row: QueueRow) => void;
  onOpenLog: (row: QueueRow) => void;
  onRetry?: (row: QueueRow) => void;
  onSelect?: (id: string) => void;
  onToggleParams?: (id: string) => void;
  paramRows: Array<QueueTaskParamRow>;
  paramsExpanded: boolean;
  paramsLoading: boolean;
  row: QueueRow;
  selected?: boolean;
}) => {
  const busy = isBusy(row.id);
  const shownParamRows = paramsExpanded ? paramRows : EMPTY_PARAM_ROWS;
  const terminal = isTerminalTaskStatus(row.status);
  /* 「移到第几位」的输入弹窗（原来的 `window.prompt`，`no-alert` 清账批换掉）。 */
  const [moveToPositionOpen, setMoveToPositionOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1 py-0.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {onSelect ? (
          <input
            aria-label={`选择任务 ${row.workflowName}`}
            checked={selected}
            className="accent-primary size-4 shrink-0"
            onChange={() => {
              onSelect(row.id);
            }}
            type="checkbox"
          />
        ) : null}
        {leading ? (
          <span className="text-ink-faint w-14 shrink-0 text-xs tabular-nums">{leading}</span>
        ) : null}
        <span className="text-ink-faint w-16 shrink-0 text-xs tabular-nums">
          <TimeAgo fallback="时间未知" value={(row.finishedAt ?? row.createdAt).getTime()} />
        </span>
        <Hint label={row.id}>
          <span className="text-ink-fainter text-3xs shrink-0 font-mono">
            {shortTaskId(row.id)}
          </span>
        </Hint>
        {etaText ? (
          <span className="text-ink-faint text-2xs shrink-0 tabular-nums">{etaText}</span>
        ) : null}
        {terminal ? (
          row.cover ? (
            <a
              aria-label={row.outputCount > 1 ? `查看产物（共 ${row.outputCount} 个）` : "查看产物"}
              className="border-border bg-canvas-deep relative block size-10 shrink-0 overflow-hidden rounded-md border"
              href={row.cover}
              rel="noreferrer"
              target="_blank"
            >
              <MediaThumbnail className="h-full w-full object-cover" src={row.cover} />
              {row.outputCount > 1 ? (
                <span className="text-3xs absolute right-0 bottom-0 rounded-tl bg-black/60 px-1 text-white">
                  {row.outputCount}
                </span>
              ) : null}
            </a>
          ) : (
            <span className="border-border text-ink-fainter text-3xs flex size-10 shrink-0 items-center justify-center rounded-md border border-dashed">
              无产物
            </span>
          )
        ) : null}
        {queueTaskDurationMs(row) === null ? null : (
          <span className="text-ink-faint text-2xs tabular-nums">
            耗时 {formatDurationMs(queueTaskDurationMs(row) ?? 0)}
          </span>
        )}
        <div className="min-w-0 flex-1 basis-48">
          <TruncatedText className="text-ink block truncate text-sm">
            {displayValue(row.workflowName)}
          </TruncatedText>
          {(() => {
            const summary = promptSummary(row.prompt);
            return summary ? (
              <TruncatedText className="text-ink-faint text-2xs block truncate">
                {summary}
              </TruncatedText>
            ) : null;
          })()}
        </div>
        {row.modelName !== null && row.modelName !== "" ? (
          <TruncatedText className="bg-subtle text-ink-muted text-2xs block max-w-40 truncate rounded-full px-2 py-0.5">
            {row.modelName}
          </TruncatedText>
        ) : null}
        {terminal ? <StatusBadge label={taskStatusLabel(row.status)} status={row.status} /> : null}
        {row.error !== null && row.error !== "" ? (
          <TruncatedText className="text-danger-strong min-w-0 basis-full truncate text-xs">
            {row.error}
          </TruncatedText>
        ) : null}
        {/* 动作组：间距拉开一档 + 悬停时图标随文字转主题色（ISSUE #4630 微交互）；
            lucide 图标走 currentColor，悬停变色只需作用在按钮字色上。 */}
        <span className="flex shrink-0 items-center gap-2">
          {onToggleParams ? (
            <Button
              aria-expanded={paramsExpanded}
              aria-label="查看这一条的输入参数"
              className="text-ink-faint hover:text-primary-strong gap-1"
              onClick={() => {
                onToggleParams(row.id);
              }}
              size="xs"
              variant="ghost"
            >
              <ChevronDown
                aria-hidden
                className={`size-3 transition-transform ${paramsExpanded ? "rotate-180" : ""}`}
                data-icon="inline-start"
              />
              参数
            </Button>
          ) : null}
          {/* 排队中还没有开始执行，没有日志可看（#5074）：只在跑动 / 终态给入口。 */}
          {terminal || row.status === "RUNNING" ? (
            <Button
              aria-label="查看这一条的执行日志"
              className="text-ink-faint hover:text-primary-strong gap-1"
              onClick={() => {
                onOpenLog(row);
              }}
              size="xs"
              variant="ghost"
            >
              <FileText aria-hidden className="size-3" data-icon="inline-start" />
              日志
            </Button>
          ) : null}
          {/* 只有真正排队中的行能调顺序：运行中 / 终态没有这个按钮，服务端也
              只认 QUEUED —— 两侧同判，不会因为竞态把「提前」当成成功。 */}
          {row.status === "QUEUED" ? (
            <>
              <Button
                aria-label="把这一条提前到队首"
                className="text-ink-faint hover:text-primary-strong gap-1"
                disabled={busy}
                onClick={() => {
                  onMoveUp(row);
                }}
                size="xs"
                variant="ghost"
              >
                <ArrowUp aria-hidden className="size-3" data-icon="inline-start" />
                {busy ? "处理中" : "提前"}
              </Button>
              {onMoveToPosition ? (
                <Button
                  aria-label="移到…（指定位置）"
                  className="text-ink-faint hover:text-primary-strong gap-1"
                  disabled={busy}
                  onClick={() => {
                    setMoveToPositionOpen(true);
                  }}
                  size="xs"
                  variant="ghost"
                >
                  移到…
                </Button>
              ) : null}
              {onMoveToPosition && moveToPositionOpen ? (
                <QueueMoveToPositionDialog
                  onClose={() => {
                    setMoveToPositionOpen(false);
                  }}
                  onSubmit={(position) => {
                    setMoveToPositionOpen(false);
                    onMoveToPosition(row, position);
                  }}
                  rowLabel={row.workflowName}
                />
              ) : null}
            </>
          ) : null}
          {terminal ? (
            <>
              {row.status === "FAILED" && onRetry ? (
                <Button
                  aria-label="重试这一条失败任务"
                  className="text-ink-faint hover:text-primary-strong gap-1"
                  disabled={busy}
                  onClick={() => {
                    onRetry(row);
                  }}
                  size="xs"
                  variant="ghost"
                >
                  重试
                </Button>
              ) : null}
              <Button
                aria-label="打开这一条的输出目录"
                className="text-ink-faint hover:text-primary-strong gap-1"
                disabled={busy}
                onClick={() => {
                  onOpenFolder(row);
                }}
                size="xs"
                variant="ghost"
              >
                <FolderOpen aria-hidden className="size-3" data-icon="inline-start" />
                输出目录
              </Button>
              <Button
                aria-label="复制去重投（复制这一条的提交内容，回画布改完再投一次）"
                className="text-ink-faint hover:text-primary-strong gap-1"
                disabled={busy}
                onClick={() => {
                  onCopy(row);
                }}
                size="xs"
                variant="ghost"
              >
                <Copy aria-hidden className="size-3" data-icon="inline-start" />
                复制去重投
              </Button>
            </>
          ) : (
            <Button
              aria-label="取消这一条"
              className="text-ink-faint hover:text-primary-strong gap-1"
              disabled={busy}
              onClick={() => {
                onCancel(row);
              }}
              size="xs"
              variant="ghost"
            >
              <X aria-hidden className="size-3" data-icon="inline-start" />
              {busy ? "处理中" : "取消"}
            </Button>
          )}
        </span>
      </div>
      {onToggleParams !== undefined && paramsExpanded ? (
        /* 展开区铺满整行：此前 pl-[4.5rem] 留出一块空白只为对齐行头，
         * 反而让参数表变窄、标签挤成竖排（#5074）。 */
        <div className="min-w-0">
          <QueueParamTable detailLoading={paramsLoading} paramRows={shownParamRows} />
        </div>
      ) : null}
    </div>
  );
};

/* memo 包在**具名箭头**外面：`memo(function X(){…})` 是命名函数表达式（本仓口径要
 * 箭头），而 `memo((…) => …)` 匿名又缺 displayName —— 先命名再包，两头都成立。 */
export const QueueRowLine = memo(QueueRowLineBase);
