"use client";

import { memo, useCallback, useMemo } from "react";
import { Boxes, ListChecks, ListOrdered, WifiOff, X } from "lucide-react";

import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { PageHeader } from "~/components/ui/page-header";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { formatDurationMs } from "~/lib/progress";
import { ProgressBar } from "~/components/ui/progress-bar";
import { StatusBadge } from "~/components/ui/status-badge";
import { SectionCard } from "~/components/workshop/ModelTestSectionCard";
import { ModelTestTree } from "~/components/workshop/ModelTestTree";
import { displayValue } from "~/lib/display-value";
import { taskStatusLabel } from "~/lib/task-state";

import type { QueueModelTreeController } from "./hooks/use-queue-model-tree";
import type { QueueMonitorController, RunningCardView } from "./hooks/use-queue-monitor";
import type { QueueRow } from "./queue-monitor-config";
import { Field, QueueOverview, RunningDetails, SectionHeading } from "./QueueMonitorParts";
import { QueueRowVirtualList } from "./QueueRowVirtualList";
import { RunningTiming } from "./RunningTiming";
import {
  CancelAllDialog,
  CancelSingleDialog,
  QueueActionBar,
  QueueBatchBar,
  QueueListFooter,
} from "./QueueMonitorActions";
import {
  averageTerminalDurationMs,
  estimateQueuedWaitMs,
  offlineBannerText,
  offlineEmptyText,
  offlineRunningCardNote,
  runningHintText,
} from "./queue-monitor-config";

/** 左树不需要「正在生成」标记：引用恒定的空集合，避免每次渲染造新 Set。 */
const EMPTY_GENERATING_MODELS = new Set<string>();

/** 在线时的跑动中富卡（#5075 从主视图拆出，守 400 行函数长度硬闸）：
 *  六格读数 + 详情 / 日志 / 取消三个动作，详情展开走 controller 的同一个门控。 */
function RunningCard({ c, running }: { c: QueueMonitorController; running: RunningCardView }) {
  return (
    <article className="bg-card border-border rounded-2xl border p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-ink-bright min-w-0 flex-1 text-sm font-semibold">
          <TruncatedText className="block truncate">
            {displayValue(running.workflowName, { fallback: "（未知工作流）" })}
          </TruncatedText>
        </h3>
        <StatusBadge label={taskStatusLabel("RUNNING")} status="RUNNING" />
      </div>
      <ProgressBar className="mt-3" label="采样进度" value={running.progressPct} />
      <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <RunningTiming
          progressPct={running.progressPct}
          progressValue={running.progressValue}
          startedAt={running.startedAt}
          stepsText={running.stepsText}
        />
        <Field label="当前节点">{running.nodeText}</Field>
        <Field label="主模型">{running.modelText}</Field>
      </dl>
      <div className="mt-3 flex justify-end gap-1">
        {/* #5075：展开统一输入 / 请求读数，与测试模型页同口径。 */}
        <Button
          aria-expanded={c.expandedId === running.id}
          aria-label="查看正在跑这条的统一输入与请求信息"
          className="h-auto gap-1"
          onClick={() => {
            c.toggleExpanded(running.id);
          }}
          size="xs"
          variant="ghost"
        >
          详情
        </Button>
        <Button
          aria-label="查看正在跑这条的执行日志"
          className="h-auto gap-1"
          onClick={() => {
            c.openLog({
              id: running.id,
              workflowName: running.workflowName,
              status: "RUNNING",
            });
          }}
          size="xs"
          variant="ghost"
        >
          日志
        </Button>
        <Button
          aria-label="取消正在跑的这条"
          className="border-border rounded-lg"
          disabled={c.isBusy(running.id)}
          onClick={() => {
            c.cancel(running.id, running.workflowName, "RUNNING");
          }}
          size="xs"
          variant="outline"
        >
          {c.isBusy(running.id) ? "处理中" : "取消这条"}
        </Button>
      </div>
      {c.expandedId === running.id ? (
        <RunningDetails
          detail={c.runningDetail}
          detailLoading={c.detailLoading}
          logs={c.runningLogs}
          paramRows={c.paramRows}
          progressPct={running.progressPct}
          settled={c.runningSettled}
        />
      ) : null}
    </article>
  );
}

function QueueListSections({
  c,
  filterLabel,
  handleCancel,
  handleCopy,
  handleMoveToPosition,
  handleMoveUp,
  handleOpenFolder,
  handleOpenLog,
  handleRetry,
  handleToggleParams,
  onClearFilter,
  queued,
  queuedRows,
  recent,
  recentRows,
  totalQueueEtaText,
}: {
  c: QueueMonitorController;
  filterLabel: string | null;
  handleCancel: (row: QueueRow) => void;
  handleCopy: (row: QueueRow) => void;
  handleMoveToPosition: (row: QueueRow, position: number) => void;
  handleMoveUp: (row: QueueRow) => void;
  handleOpenFolder: (row: QueueRow) => void;
  handleOpenLog: (row: QueueRow) => void;
  handleRetry: (row: QueueRow) => void;
  handleToggleParams: (id: string) => void;
  onClearFilter: () => void;
  queued: Array<{ position: number | null; row: QueueRow }>;
  queuedRows: Array<{ etaText?: string; leading?: string; row: QueueRow }>;
  recent: Array<QueueRow>;
  recentRows: Array<{ leading: string; row: QueueRow }>;
  totalQueueEtaText: string;
}) {
  return (
    <>
      <section aria-labelledby="queue-waiting-heading">
        <QueueBatchBar c={c} />
        <SectionHeading id="queue-waiting-heading">
          {`排队中（总计 ${String(c.stats.queued)} · 当前列表 ${String(queued.length)}）`}
        </SectionHeading>
        {!c.loading && queued.length > 0 ? (
          <p className="text-ink-faint mb-2 text-xs" role="status">
            {totalQueueEtaText}
          </p>
        ) : null}
        {c.loading ? (
          /* 加载期不出现「没有排队中的条目」：与队列行同形的骨架行。 */
          <div aria-label="加载队列" className="flex flex-col gap-2" role="status">
            {[0, 1, 2].map((i) => (
              <Skeleton className="h-24 w-full rounded-xl" key={i} />
            ))}
          </div>
        ) : queued.length > 0 ? (
          <QueueRowVirtualList
            expandedId={c.expandedId}
            isBusy={c.isBusy}
            onCancel={handleCancel}
            onCopy={handleCopy}
            onMoveToPosition={handleMoveToPosition}
            onMoveUp={handleMoveUp}
            onOpenFolder={handleOpenFolder}
            onOpenLog={handleOpenLog}
            onRetry={handleRetry}
            onSelect={c.toggleSelect}
            onToggleParams={handleToggleParams}
            paramRows={c.paramRows}
            paramsLoading={c.detailLoading}
            rows={queuedRows}
            selectedIds={c.selectedIds}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-ink-fainter flex items-center gap-1.5 text-xs">
              <ListOrdered aria-hidden className="size-3.5" />
              {filterLabel
                ? `在「${filterLabel}」下没有排队中的条目。`
                : "没有排队中的条目。提交新任务后它会出现在这里，位次按提交先后排。"}
            </p>
            {filterLabel ? (
              <Button
                className="h-auto rounded-lg px-2.5 py-1"
                onClick={onClearFilter}
                size="xs"
                variant="outline"
              >
                清除筛选
              </Button>
            ) : null}
          </div>
        )}
      </section>

      <section aria-labelledby="queue-recent-heading">
        <SectionHeading id="queue-recent-heading">最近结果</SectionHeading>
        {c.loading ? (
          <div aria-label="加载最近结果" className="flex flex-col gap-2" role="status">
            {[0, 1, 2].map((i) => (
              <Skeleton className="h-24 w-full rounded-xl" key={i} />
            ))}
          </div>
        ) : recent.length > 0 ? (
          <QueueRowVirtualList
            expandedId={c.expandedId}
            isBusy={c.isBusy}
            onCancel={handleCancel}
            onCopy={handleCopy}
            onMoveToPosition={handleMoveToPosition}
            onMoveUp={handleMoveUp}
            onOpenFolder={handleOpenFolder}
            onOpenLog={handleOpenLog}
            onRetry={handleRetry}
            onSelect={c.toggleSelect}
            onToggleParams={handleToggleParams}
            paramRows={c.paramRows}
            paramsLoading={c.detailLoading}
            rows={recentRows}
            selectedIds={c.selectedIds}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-ink-fainter text-xs">
              {filterLabel
                ? `在「${filterLabel}」下还没有跑完过的任务。`
                : c.todayOnly
                  ? "今日没有跑完的任务。"
                  : "还没有跑完过的任务。完整历史在侧栏「历史」里看。"}
            </p>
            {filterLabel ? (
              <Button
                className="h-auto rounded-lg px-2.5 py-1"
                onClick={onClearFilter}
                size="xs"
                variant="outline"
              >
                清除筛选
              </Button>
            ) : c.todayOnly ? (
              <Button
                className="h-auto rounded-lg px-2.5 py-1"
                onClick={c.clearTodayFilter}
                size="xs"
                variant="outline"
              >
                查看全部时间
              </Button>
            ) : null}
          </div>
        )}
      </section>
    </>
  );
}

function QueueRunningSection({
  c,
  keepIds,
  offlineNote,
  running,
  runningHint,
  runningRows,
}: {
  c: QueueMonitorController;
  keepIds: ReadonlySet<string>;
  offlineNote: string;
  running: QueueMonitorController["running"];
  runningHint: { description: string; title: string };
  runningRows: QueueMonitorController["runningRows"];
}) {
  return (
    <section aria-labelledby="queue-running-heading">
      <SectionHeading id="queue-running-heading">跑动中</SectionHeading>
      {c.loading ? (
        <div aria-label="加载跑动中" className="flex flex-col gap-3" role="status">
          {[0, 1].map((i) => (
            <Skeleton className="h-32 w-full rounded-2xl" key={i} />
          ))}
        </div>
      ) : running !== null && keepIds.has(running.id) ? (
        <RunningCard c={c} running={running} />
      ) : running === null && runningRows.length > 0 ? (
        <ol className="flex flex-col gap-3">
          {runningRows.map((row) => (
            <li className="bg-card border-border rounded-2xl border p-4" key={row.id}>
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-ink-bright min-w-0 flex-1 text-sm font-semibold">
                  <TruncatedText className="block truncate">
                    {displayValue(row.workflowName, {
                      fallback: "（未知工作流）",
                    })}
                  </TruncatedText>
                </h3>
                <StatusBadge label={taskStatusLabel("RUNNING")} status="RUNNING" />
              </div>
              <ProgressBar className="mt-3" label="采样进度" value={row.progress} />
              <p className="text-ink-fainter mt-2 text-xs">{offlineNote}</p>
              <div className="mt-3 flex justify-end gap-1">
                <Button
                  aria-label="查看正在跑这条的执行日志"
                  className="h-auto gap-1"
                  onClick={() => {
                    c.openLog({
                      id: row.id,
                      workflowName: row.workflowName,
                      status: row.status,
                      error: row.error,
                    });
                  }}
                  size="xs"
                  variant="ghost"
                >
                  日志
                </Button>
                <Button
                  aria-label="取消正在跑的这条"
                  className="border-border rounded-lg"
                  disabled={c.isBusy(row.id)}
                  onClick={() => {
                    c.cancel(row.id, row.workflowName, row.status);
                  }}
                  size="xs"
                  variant="outline"
                >
                  {c.isBusy(row.id) ? "处理中" : "取消这条"}
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          description={runningHint.description}
          minHeightClass="min-h-30"
          title={runningHint.title}
          variant="hint"
        />
      )}
    </section>
  );
}

export const QueueMonitorView = memo(function QueueMonitorView({
  c,
  onOpenComfyui,
  onOpenVideoQueue,
  tree,
}: {
  c: QueueMonitorController;
  onOpenComfyui: () => void;
  onOpenVideoQueue: () => void;
  tree: QueueModelTreeController;
}) {
  /* 先收成局部常量：属性上的收窄在事件闭包里会失效，不收就得写
   * `c.running?.id ?? ""` 这种「拿空串假装它存在」的兜底。 */
  const running = c.running;
  /* 按左树选中的模型过滤三段列表（#5019）：位次保持真实队列序，不因筛选重排。 */
  const allRows = useMemo(
    () => [...c.runningRows, ...c.queued.map((entry) => entry.row), ...c.recent],
    [c.runningRows, c.queued, c.recent],
  );
  const keepIds = useMemo(() => tree.filterIds(allRows), [tree, allRows]);
  /* 三段过滤都进 memo：700+ 行的队列里，视图每次渲染重扫一遍是白干，
   * 而且新数组身份会击穿下游已 memo 的行组件。 */
  const runningRows = useMemo(
    () => c.runningRows.filter((row) => keepIds.has(row.id)),
    [c.runningRows, keepIds],
  );
  const queued = useMemo(
    () => c.queued.filter((entry) => keepIds.has(entry.row.id)),
    [c.queued, keepIds],
  );
  const recent = useMemo(() => c.recent.filter((row) => keepIds.has(row.id)), [c.recent, keepIds]);
  /* 虚拟列表的项形状在这里定型，位次文案也只算一次。 */
  const avgDurationMs = useMemo(() => averageTerminalDurationMs(c.recent), [c.recent]);
  const runningRemainingMs = c.running?.remainingMs ?? null;
  const queuedRows = useMemo(
    () =>
      queued.map(({ position, row }) => {
        const waitMs = c.paused
          ? null
          : estimateQueuedWaitMs(position, avgDurationMs, runningRemainingMs);
        const etaText = c.paused
          ? "暂停中，不估算"
          : waitMs === null
            ? "预计等待：估算中"
            : `预计等待：约 ${formatDurationMs(waitMs)}（估算）`;
        return {
          etaText,
          leading: position === null ? "排队中" : `第 ${String(position)} 位`,
          row,
        };
      }),
    [avgDurationMs, c.paused, queued, runningRemainingMs],
  );
  const totalQueueEtaText = c.paused
    ? "暂停中，不估算"
    : avgDurationMs === null
      ? "总预计等待：估算中"
      : `总预计等待：约 ${formatDurationMs(
          estimateQueuedWaitMs(c.stats.queued, avgDurationMs, runningRemainingMs) ??
            avgDurationMs * c.stats.queued,
        )}（估算）`;
  const recentRows = useMemo(() => recent.map((row) => ({ leading: "", row })), [recent]);
  /* 空态判据看**未筛选**的全量：筛到一个不剩时不能误报「一条任务都没有」。 */
  const hasAny =
    running !== null || c.runningRows.length > 0 || c.queued.length > 0 || c.recent.length > 0;
  /* 「取消全部」的判据只看**还能取消**的行：终态任务留在「最近结果」里不算。
   * 用 `hasAny` 会让只有历史记录时也亮着按钮，点了只回一句「已取消 0 条」。 */
  const hasActive = running !== null || c.runningRows.length > 0 || c.queued.length > 0;
  const empty = offlineEmptyText();
  const banner = offlineBannerText();
  const runningHint = runningHintText(c.online, c.waitingCount);
  const offlineNote = offlineRunningCardNote();
  /* 树选中的用途收窄到三档（选中为空时给 image，selectedValue 为空串不会误亮叶子）。 */
  const treeKind = tree.selection?.kind;
  const treeCurrentKind = treeKind === "video" || treeKind === "chat" ? treeKind : "image";

  /* 逐行闭包收在行组件自己的 render 里（QueueRowLine 已 memo），视图这里
   * 只传稳定 handler。controller 的六个方法本身是 useCallback 稳定的，逐个
   * 作为依赖：每 2s 的轮询不会换掉这些身份，否则行组件的 memo 等于没写。 */
  const {
    cancel,
    copyForReprint,
    moveToPosition,
    moveUp,
    openFolder,
    openLog,
    retry,
    toggleExpanded,
  } = c;
  const handleToggleParams = useCallback(
    (id: string) => {
      toggleExpanded(id);
    },
    [toggleExpanded],
  );
  const handleCancel = useCallback(
    (row: QueueRow) => {
      cancel(row.id, row.workflowName, row.status);
    },
    [cancel],
  );
  const handleMoveUp = useCallback(
    (row: QueueRow) => {
      void moveUp(row);
    },
    [moveUp],
  );
  const handleMoveToPosition = useCallback(
    (row: QueueRow, position: number) => {
      void moveToPosition(row, position);
    },
    [moveToPosition],
  );
  const handleRetry = useCallback(
    (row: QueueRow) => {
      void retry(row);
    },
    [retry],
  );
  const handleCopy = useCallback(
    (row: QueueRow) => {
      void copyForReprint(row);
    },
    [copyForReprint],
  );
  const handleOpenFolder = useCallback(
    (row: QueueRow) => {
      void openFolder(row);
    },
    [openFolder],
  );
  const handleOpenLog = useCallback(
    (row: QueueRow) => {
      openLog(row);
    },
    [openLog],
  );

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="wide"
    >
      {/* 屏名由页签给出，页头不再重复一次可见标题（`srTitle` 只留给读屏）——
          此前页签写「队列」、这里的大标题也写「队列」，同一件事占两行而读者
          什么都没多知道（ISSUE #1693，接 ISSUE #1423 没走完的那一半）。
          那句「多久读一次、位次怎么排」不是每次看屏都要读的，收成悬浮说明 ——
          由顶栏标题右侧那颗问号承载（`viewHelp()`），页头里不再放第二颗。 */}
      <PageHeader srTitle={pageHeaderTitle("queue")} />

      {/* 位次统计与操作挂到顶栏（`ViewActions`）—— 见 `ViewActions` 里那段
          「屏名由页签给出之后，留在屏内那一行只剩右对齐的几颗控件」（ISSUE #1871）。 */}
      <QueueActionBar
        cancelAllBusy={c.cancelAllBusy}
        hasActive={hasActive}
        lastSyncedAt={c.lastSyncedAt}
        onOpenVideoQueue={onOpenVideoQueue}
        pauseBusy={c.pauseBusy}
        paused={c.paused}
        refresh={c.refresh}
        refreshing={c.refreshing}
        requestCancelAll={c.requestCancelAll}
        togglePause={c.togglePause}
        waitingCount={c.waitingCount}
      />

      {c.refreshError === null ? null : (
        <div className="mb-6" role="alert">
          <EmptyState
            description={`${c.refreshError}。当前列表保留上一次成功读数，不代表实时队尾。`}
            variant="hint"
          />
        </div>
      )}

      {c.loadError !== null && c.loadError !== "" ? (
        <div className="mb-6" role="alert">
          <EmptyState
            className="mb-0"
            description="读不到任务记录时不沿用旧数据 —— 把已经结束的条目显示成还在跑，比读到空更坏。可能是服务未启动或网络中断。"
            title={c.loadError}
            variant="hint"
          />
          <div className="mt-2">
            <Button
              className="h-auto rounded-lg px-2.5 py-1"
              onClick={() => {
                c.refresh(true);
              }}
              size="xs"
              variant="outline"
            >
              重试
            </Button>
          </div>
        </div>
      ) : null}
      {/* 离线且还有任务：横幅说明「不会开始」，列表照常铺开（数据来自本地库） */}
      {!c.online && hasAny ? (
        <Alert className="mb-6" variant="warning">
          <WifiOff />
          <AlertTitle>{banner.title}</AlertTitle>
          <AlertDescription>{banner.description}</AlertDescription>
          <AlertAction>
            <Button
              className="border-warning/40 text-warning-strong hover:bg-warning/10 h-auto gap-1 rounded-lg px-2.5 py-1"
              onClick={onOpenComfyui}
              size="xs"
              variant="outline"
            >
              去「ComfyUI」页启动
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      {/* 离线且一条任务都没有：保留整页空态（有按钮的引导入口） */}
      {!c.online && !hasAny ? (
        <EmptyState
          action={
            <Button onClick={onOpenComfyui} size="sm" variant="outline">
              去「ComfyUI」页启动
            </Button>
          }
          description={empty.description}
          icon={ListChecks}
          title={empty.title}
        />
      ) : null}

      {c.online || hasAny ? (
        <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
          {/* ── 左栏：用途 / 模式 / 模型 树（#5019）—— 选中一片叶子即按模型
              过滤右侧三段列表；再点同一片取消筛选。候选口径与测试模型页
              同一份（useModelTestTree）。 ── */}
          <aside className="w-full shrink-0 xl:w-64">
            <SectionCard hint="按模型筛选队列" icon={<Boxes />} title="用途 / 模式 / 模型">
              {tree.loading ? (
                <div aria-label="加载中" className="flex flex-col gap-2" role="status">
                  {[0, 1, 2].map((i) => (
                    <Skeleton className="h-9 w-full rounded-lg" key={i} />
                  ))}
                </div>
              ) : tree.entries.length === 0 ? (
                <p className="text-ink-muted bg-canvas rounded-lg px-3 py-2 text-xs leading-relaxed">
                  还没有可选的模型候选 —— 到测试模型页或「设置 → 远程模型」配置后出现在这里。
                </p>
              ) : (
                <ModelTestTree
                  className="text-sm"
                  currentKind={treeCurrentKind}
                  currentMode={tree.selection?.mode ?? ""}
                  entries={tree.entries}
                  generatingModels={EMPTY_GENERATING_MODELS}
                  loading={false}
                  onSelect={tree.select}
                  selectedValue={tree.selection?.value ?? ""}
                />
              )}
            </SectionCard>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col gap-6">
            {/* 筛选提示：选中模型后亮出来源与清除入口，不靠记忆记住当前筛的是谁。 */}
            {tree.activeLabel ? (
              <p
                className="border-primary/30 bg-primary-soft text-primary-strong flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs"
                role="status"
              >
                已按模型筛选：{tree.activeLabel}
                <Button
                  aria-label="清除模型筛选"
                  className="gap-1 rounded-full px-2"
                  onClick={tree.clear}
                  size="xs"
                  variant="ghost"
                >
                  <X aria-hidden className="size-3" data-icon="inline-start" />
                  清除
                </Button>
              </p>
            ) : null}

            {/* 搜索 / 状态筛选 / 全局指标：主视图只保留三段任务明细。 */}
            <QueueOverview
              hasMore={c.hasMore}
              loadedCount={c.loadedCount}
              loadingMore={c.loadingMore}
              matchedCount={c.matchedCount}
              onClearToday={c.clearTodayFilter}
              onLoadMore={c.loadMore}
              onSearchChange={c.setSearch}
              onStatusChange={c.setStatusFilter}
              onTodayFilter={c.selectTodayFilter}
              search={c.search}
              stats={c.stats}
              statusFilter={c.statusFilter}
              todayOnly={c.todayOnly}
              total={c.total}
            />
            <QueueRunningSection
              c={c}
              keepIds={keepIds}
              offlineNote={offlineNote}
              running={running}
              runningHint={runningHint}
              runningRows={runningRows}
            />

            <QueueListSections
              c={c}
              filterLabel={tree.activeLabel}
              handleCancel={handleCancel}
              handleCopy={handleCopy}
              handleMoveToPosition={handleMoveToPosition}
              handleMoveUp={handleMoveUp}
              handleOpenFolder={handleOpenFolder}
              handleOpenLog={handleOpenLog}
              handleRetry={handleRetry}
              handleToggleParams={handleToggleParams}
              onClearFilter={tree.clear}
              queued={queued}
              queuedRows={queuedRows}
              recent={recent}
              recentRows={recentRows}
              totalQueueEtaText={totalQueueEtaText}
            />
            <QueueListFooter c={c} />
          </div>
        </div>
      ) : null}

      <CancelAllDialog
        busy={c.cancelAllBusy}
        onClose={c.closeCancelAll}
        onConfirm={() => {
          void c.confirmCancelAll();
        }}
        open={c.cancelAllOpen}
      />
      <CancelSingleDialog
        busy={c.cancelConfirm !== null && c.isBusy(c.cancelConfirm.id)}
        onClose={c.closeCancelConfirm}
        onConfirm={() => {
          void c.confirmCancel();
        }}
        target={c.cancelConfirm}
      />
    </DocumentFrame>
  );
});
