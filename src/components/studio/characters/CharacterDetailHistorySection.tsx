"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "~/components/ui/button";
import { displayValue } from "~/lib/display-value";
import { cn } from "~/lib/utils";
import type { CharacterDetailModalProps } from "./CharacterDetailModalParts";
import { historyTime } from "./CharacterDetailModalParts";

type CharacterHistoryRow = NonNullable<CharacterDetailModalProps["history"]>[number];

/** 当前历史条目的详情卡：提示词 / 错误文本可展开收起。 */
const CharacterHistoryDetailCard = ({ activeHistory }: { activeHistory: CharacterHistoryRow }) => {
  const [historyTextExpanded, setHistoryTextExpanded] = useState(false);

  return (
    <div className="bg-panel-deep text-2xs flex flex-col gap-1 rounded-lg p-2">
      <p className="text-ink-strong">
        工作流 {displayValue(activeHistory.workflowName)} · 模型{" "}
        {displayValue(activeHistory.modelName)}
      </p>
      <p className="text-ink-faint">
        状态 {displayValue(activeHistory.status)} · 时间 {historyTime(activeHistory.createdAt)} ·
        产物 {activeHistory.imageCount} 张
      </p>
      <p
        className={cn(
          "text-ink-faint",
          historyTextExpanded ? "whitespace-pre-wrap" : "line-clamp-2",
        )}
      >
        提示词 {displayValue(activeHistory.prompt)}
      </p>
      {activeHistory.error === null ? null : (
        <p
          className={cn(
            "text-danger-strong",
            historyTextExpanded ? "whitespace-pre-wrap" : "line-clamp-2",
          )}
        >
          错误 {displayValue(activeHistory.error)}
        </p>
      )}
      <Button
        className="w-fit px-0"
        onClick={() => {
          setHistoryTextExpanded((value) => !value);
        }}
        size="xs"
        type="button"
        variant="link"
      >
        {historyTextExpanded ? "收起" : "展开完整信息"}
      </Button>
    </div>
  );
};

/** 生成历史区：当前条目详情 + 失败重试 + 全量条目切换。 */
export const CharacterDetailHistorySection = ({
  activeHistory,
  activePortrait,
  history,
  historyError,
  historyLoading,
  historyUrl,
  onRetryHistory,
  onSelectHistory,
}: {
  activeHistory: CharacterHistoryRow | null;
  activePortrait: string | null;
  history: CharacterDetailModalProps["history"];
  historyError: string | null;
  historyLoading: boolean;
  historyUrl: string | null;
  onRetryHistory?: (() => void) | undefined;
  onSelectHistory: (row: CharacterHistoryRow) => void;
}) => {
  return (
    <div className="border-border-subtle flex min-h-0 flex-col gap-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-ink-strong text-xs font-medium">生成历史</p>
        <span className="text-ink-fainter text-2xs">
          {historyError === null
            ? historyLoading
              ? "读取中…"
              : `共 ${history?.length ?? 0} 条`
            : "读取失败"}
        </span>
      </div>
      {historyError === null ? (
        history !== null && history.length === 0 ? (
          /* 成功返回空数组才叫「暂无」（相关记录 P1-b），并给下一步入口。 */
          <p className="text-ink-fainter text-2xs">暂无生成历史，可点「重新生图」发起一次。</p>
        ) : activeHistory === null ? (
          <p className="text-ink-fainter text-2xs">
            {history === null ? "读取中…" : "点选一张候选立绘或下方历史条目查看生成信息。"}
          </p>
        ) : (
          <CharacterHistoryDetailCard activeHistory={activeHistory} />
        )
      ) : (
        /* 读取失败 ≠ 从没生成过（相关记录 P1-b）：给原因 + 重试，不再冒充空态。 */
        <div
          className="flex items-center justify-between gap-2"
          data-testid="character-history-error"
        >
          <p className="text-danger-strong text-2xs wrap-break-word">
            生成历史读取失败：{historyError}
          </p>
          {onRetryHistory !== undefined && (
            <Button onClick={onRetryHistory} size="xs" type="button" variant="outline">
              <RefreshCw aria-hidden className="size-4" data-icon="inline-start" />
              重试
            </Button>
          )}
        </div>
      )}
      {history !== null && history.length > 0 ? (
        <div className="custom-scrollbar flex max-h-40 flex-col gap-1 overflow-y-auto">
          {history.map((row) => (
            <Button
              className={cn(
                "flex h-auto flex-col items-start gap-0 px-2 py-1 text-left",
                row.url === (historyUrl ?? activePortrait) && "bg-primary-soft",
              )}
              key={row.taskId}
              onClick={() => {
                onSelectHistory(row);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              <span className="text-ink-strong text-2xs">
                {historyTime(row.createdAt)} · {displayValue(row.workflowName)}
              </span>
              <span className="text-ink-fainter text-2xs">
                {displayValue(row.modelName)} · {displayValue(row.status)} · {row.imageCount} 张
              </span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
};
