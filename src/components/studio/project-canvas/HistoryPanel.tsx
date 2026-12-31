"use client";

import { emitAppEvent } from "~/lib/app-events";
import { HistoryPanelFooter } from "./HistoryPanelFooter";
import { useHistoryPanel } from "./hooks/use-history-panel";
import {
  HistoryPanelContent,
  HistoryPanelErrorBanner,
  HistoryPanelFilterBar,
  HistoryPanelHeader,
  HistoryPanelScopeTabs,
  type HistoryUseTask,
} from "./HistoryPanelParts";

/* ── Component ─────────────────────────────────────────────── */

type HistoryPanelProps = {
  onClose: () => void;
  /** 把历史产出投放到画布（由 ProjectCanvas 实现建节点）。 */
  onUse?: (task: HistoryUseTask) => void;
  /** 当前画布项目 id；有值时默认只看本项目记录。 */
  projectId?: string | null;
};

export const HistoryPanel = ({ onClose, projectId, onUse }: HistoryPanelProps) => {
  const {
    tasks,
    loading,
    error,
    scope,
    filter,
    display,
    activeCount,
    globalCount,
    canLoadMore,
    hasMore,
    loadingMore,
    loadMore,
    setScope,
    setFilter,
    setDisplay,
    refresh,
  } = useHistoryPanel({ projectId });

  const openHistory = () => {
    onClose();
    emitAppEvent("workspace:navigate", { view: "history" });
  };

  return (
    <aside className="bg-panel border-border-strong flex h-full w-90 shrink-0 flex-col overflow-hidden border-l">
      {/* ── Header ── */}
      <HistoryPanelHeader
        activeCount={activeCount}
        display={display}
        onClose={onClose}
        onDisplayChange={setDisplay}
        onRefresh={refresh}
      />

      {/* ── 作用域切换（仅在有项目时出现）── */}
      {projectId !== undefined && projectId !== null && projectId !== "" && (
        <HistoryPanelScopeTabs onScopeChange={setScope} scope={scope} />
      )}

      {/* ── 类型筛选（pill）── */}
      <HistoryPanelFilterBar filter={filter} onFilterChange={setFilter} />

      {/* ── Error banner ── */}
      {error !== null && error !== "" && (
        <HistoryPanelErrorBanner error={error} onRetry={refresh} />
      )}

      {/* ── Content ── */}
      <div className="min-w-0 flex-1 overflow-y-auto px-2 pb-4">
        <HistoryPanelContent
          display={display}
          globalCount={globalCount}
          loading={loading}
          onScopeChange={setScope}
          onUse={onUse}
          scope={scope}
          tasks={tasks}
        />
        {!loading && tasks.length > 0 ? (
          <HistoryPanelFooter
            canLoadMore={canLoadMore}
            hasMore={hasMore}
            loadingMore={loadingMore}
            onLoadMore={loadMore}
            onOpenHistory={openHistory}
            shownCount={tasks.length}
          />
        ) : null}
      </div>
    </aside>
  );
};
