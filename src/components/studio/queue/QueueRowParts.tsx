"use client";

// 队列与运行 · **行与参数表**：一条度量、展开后的输入参数表，以及队列那一行本身
// （`QueueRowLine`，memo + 稳定回调）；行内动作组拆到 `QueueRowActions` 以收窄 props 与复杂度。

import { memo } from "react";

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

import { QueueRowActions } from "./QueueRowActions";
import type { QueueTaskLogTarget } from "./QueueTaskLogModal";
import type { QueueRow } from "./queue-monitor-config";
import { promptSummary, queueTaskDurationMs, shortTaskId } from "./queue-monitor-config";
import type { QueueTaskParamRow } from "./queue-task-params";

/** 一条度量：瓦片里的「上标签下数值」。数值是「算出来的字符串」，空值不假装是 0。 */
export const Field = ({ label, children }: { children: string; label: string }) => {
  return (
    <div className="bg-canvas min-w-0 rounded-xl px-3.5 py-3">
      <dt className="text-ink-fainter text-2xs truncate">{label}</dt>
      <dd className="text-ink-strong mt-0.5 min-w-0 tabular-nums">
        {/* 值变了闪一下：key 换成当前值即触发重挂载；值没变就不重播。 */}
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

/** 展开后的输入参数表：两列网格，行来自 `queue-task-params` 的纯派生（长值已截断）。 */
export const QueueParamTable = ({
  detailError,
  detailLoading,
  onRetry,
  paramRows,
}: {
  detailError?: string | null | undefined;
  detailLoading: boolean;
  onRetry?: (() => void) | undefined;
  paramRows: Array<QueueTaskParamRow>;
}) => {
  if (detailLoading) {
    return <p className="text-ink-fainter px-0.5 text-xs">正在读取任务详情…</p>;
  }
  if (detailError) {
    return (
      <div className="flex flex-wrap items-center gap-2 px-0.5 text-xs">
        <span className="text-danger-strong">{detailError}</span>
        {onRetry ? (
          <Button
            className="h-auto px-0 underline underline-offset-2"
            onClick={onRetry}
            size="xs"
            type="button"
            variant="ghost"
          >
            重试
          </Button>
        ) : null}
      </div>
    );
  }
  if (paramRows.length === 0) {
    return <p className="text-ink-fainter px-0.5 text-xs">没有读到可展示的输入参数。</p>;
  }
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

/** 参数表未展开时的稳定空数组：父级不再为每行现造 `[]`。 */
const EMPTY_PARAM_ROWS: Array<QueueTaskParamRow> = [];

type QueueRowLineProps = {
  etaText?: string | undefined;
  isBusy: (id: string) => boolean;
  leading?: string | undefined;
  onCancel: (row: QueueRow) => void;
  onCopy: (row: QueueRow) => void;
  onMoveToPosition?: ((row: QueueRow, position: number) => void) | undefined;
  onMoveUp: (row: QueueRow) => void;
  onOpenFolder: (row: QueueRow) => void;
  onOpenLog: (task: QueueTaskLogTarget) => void;
  onRetry?: ((row: QueueRow) => void) | undefined;
  onSelect?: ((id: string) => void) | undefined;
  onToggleParams?: (id: string) => void;
  paramRows: Array<QueueTaskParamRow>;
  paramsExpanded: boolean;
  paramsLoading: boolean;
  row: QueueRow;
  selected?: boolean;
};

/** 行首：选择框 / 位次 / 时间 / 任务 ID / 预计时间 / 产物缩略 / 耗时。 */
const QueueRowLeading = ({
  etaText,
  leading,
  onSelect,
  row,
  selected,
}: {
  etaText?: string | undefined;
  leading?: string | undefined;
  onSelect?: ((id: string) => void) | undefined;
  row: QueueRow;
  selected: boolean;
}) => {
  const terminal = isTerminalTaskStatus(row.status);
  return (
    <>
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
        <span className="text-ink-fainter text-3xs shrink-0 font-mono">{shortTaskId(row.id)}</span>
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
    </>
  );
};

/**
 * 一行任务。排队行给 `leading`（位次），最近结果行不给（由状态徽标说话）。
 * 状态走 StatusBadge 语义色档、视图不出现颜色档；动作走 Button 基元。
 * memo + 稳定回调：父级的轮询每秒都换一批 props 身份，行级闭包若由父级现造，
 * memo 形同虚设。回调统一收成 `(row|id) => void`，
 * 每行的 `onClick` 闭包在本组件自己的 render 里生成。
 */
const QueueRowLineBase = (props: QueueRowLineProps) => {
  const { row, leading, etaText, isBusy, onSelect, selected = false } = props;
  const { paramsExpanded, paramsLoading, paramRows } = props;
  const busy = isBusy(row.id);
  const shownParamRows = paramsExpanded ? paramRows : EMPTY_PARAM_ROWS;
  const terminal = isTerminalTaskStatus(row.status);
  return (
    <div className="flex flex-col gap-1 py-0.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <QueueRowLeading
          etaText={etaText}
          leading={leading}
          onSelect={onSelect}
          row={row}
          selected={selected}
        />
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
        <QueueRowActions actions={props} busy={busy} paramsExpanded={paramsExpanded} row={row} />
      </div>
      {props.onToggleParams !== undefined && paramsExpanded ? (
        <div className="min-w-0">
          <QueueParamTable detailLoading={paramsLoading} paramRows={shownParamRows} />
        </div>
      ) : null}
    </div>
  );
};

/* memo 包在**具名箭头**外面：先命名再包，displayName 与本仓箭头口径两头都成立。 */
export const QueueRowLine = memo(QueueRowLineBase);
