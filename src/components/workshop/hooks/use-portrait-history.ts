"use client";

import React from "react";
import { formatClock } from "~/lib/time-format";
import { fetchGenerationLogs } from "~/lib/workshop/generation-log-client";
import type { PersistableGenerationLog } from "~/lib/workshop/generation-log-client";
import type { PortraitSession } from "~/components/workshop/hooks/use-character-portrait";

export function usePortraitHistory(sessionLog: PortraitSession["log"]) {
  /* 生成日志历史（跨刷新 / 重启可回看）：点「历史」按需拉取，不做实时轮询。 */
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [history, setHistory] = React.useState<Array<PersistableGenerationLog> | null>(null);
  const [historyFailed, setHistoryFailed] = React.useState(false);
  const loadHistory = () => {
    setHistoryOpen(true);
    if (history) {
      return;
    }
    /* 失败与空态分开说：失败时把 history 复位成 null，重开「历史」可重试。 */
    void fetchGenerationLogs("portrait", 100).then((res) => {
      setHistory(res.entries);
      setHistoryFailed(!res.ok);
      if (!res.ok) {
        setHistory(null);
      }
    });
  };

  /* 日志/历史逐行时刻在行数据里派生一次（口径）：这两份列表随生成态
   * 追加、历史异步加载后重渲，逐行 formatClock 会在每次父渲染重复构造 Date + Intl。 */
  const sessionLogRows = React.useMemo(
    () => sessionLog.map((entry) => ({ entry, clock: formatClock(entry.ts) })),
    [sessionLog],
  );
  const historyRows = React.useMemo(
    () => (history ?? []).map((entry) => ({ entry, clock: formatClock(entry.ts) })),
    [history],
  );

  return {
    history,
    historyFailed,
    historyOpen,
    historyRows,
    loadHistory,
    sessionLogRows,
  };
}
